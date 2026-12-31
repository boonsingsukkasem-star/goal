-- The original RPCs remain available during deployment. The v2 worker reads
-- the processed marker and reserves a numbered attempt under the same lock.
create function public.reserve_news_ingestion_v2(
  p_correlation_id uuid, p_topic_key text, p_language text, p_daily_limit integer, p_message_id text
)
returns table (should_process boolean, outcome text, attempt_count integer)
language plpgsql security invoker set search_path = ''
as $$
declare
  current_run public.news_ingestion_runs%rowtype;
  reservation record;
  event_key text := 'news-ingestion:' || p_correlation_id::text;
begin
  -- Match v1 lock order (budget, then run) so an old worker cannot deadlock a claim.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended((timezone('utc', now()))::date::text || ':news-budget', 7215)
  );
  select * into current_run from public.news_ingestion_runs
    where correlation_id = p_correlation_id for update;
  if public.is_news_ingestion_processed(p_message_id, event_key) then
    return query select false, 'already_processed'::text, current_run.attempt_count;
    return;
  end if;
  if current_run.status = 'failed' and current_run.error_code in (
    'OPENAI_KEY_EXPIRED', 'OPENAI_KEY_INVALID', 'OPENAI_ACCESS_DENIED', 'OPENAI_QUOTA_EXHAUSTED'
  ) then
    -- Also protect terminal failures left by the previous version of the worker.
    return query select false, 'terminal_failure'::text, current_run.attempt_count;
    return;
  end if;
  select * into strict reservation from public.reserve_news_ingestion(
    p_correlation_id, p_topic_key, p_language, p_daily_limit
  );
  select * into strict current_run from public.news_ingestion_runs
    where correlation_id = p_correlation_id;
  if current_run.topic_key <> p_topic_key or current_run.language <> p_language then
    raise exception 'News reservation does not match its original topic or language';
  end if;
  if reservation.outcome in ('completed', 'budget_exhausted') then
    perform public.record_news_ingestion_processed(p_message_id, event_key,
      jsonb_build_object('articleCount', current_run.article_count, 'outcome', reservation.outcome));
  end if;
  return query select reservation.should_process, reservation.outcome, current_run.attempt_count;
end;
$$;

-- A worker can lose its lease while waiting for the provider. Lock and check
-- the attempt BEFORE touching articles, notifications, or either job ledger.
create function public.finish_news_ingestion_v2(
  p_correlation_id uuid, p_attempt_count integer, p_message_id text, p_delivery_count integer,
  p_payload jsonb, p_articles jsonb, p_error_code text, p_terminal boolean
)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  current_run public.news_ingestion_runs%rowtype;
  event_key text := 'news-ingestion:' || p_correlation_id::text;
  article jsonb;
  article_id uuid;
  article_ids uuid[] := '{}';
  result jsonb;
begin
  select * into strict current_run from public.news_ingestion_runs
    where correlation_id = p_correlation_id for update;
  if public.is_news_ingestion_processed(p_message_id, event_key)
    or current_run.status in ('completed', 'budget_exhausted') then
    return jsonb_build_object('outcome', 'already_processed');
  end if;
  if current_run.attempt_count is distinct from p_attempt_count then
    return jsonb_build_object('outcome', 'stale_attempt');
  end if;
  if current_run.status = 'failed' and p_terminal is false
    and p_error_code = current_run.error_code then
    -- Repeating the same transient failure after a lost commit reply must
    -- still request queue redelivery, not acknowledge it as terminal.
    return jsonb_build_object('outcome', 'retryable_failure');
  end if;
  if current_run.status <> 'running' then
    return jsonb_build_object('outcome', 'stale_attempt');
  end if;
  if p_payload ->> 'correlationId' is distinct from p_correlation_id::text
    or p_payload ->> 'topicKey' is distinct from current_run.topic_key
    or p_payload ->> 'language' is distinct from current_run.language
    or p_terminal is null or jsonb_typeof(p_articles) is distinct from 'array'
    or jsonb_array_length(p_articles) > 10 then
    raise exception 'Invalid news finalization payload';
  end if;

  if p_error_code is null then
    if p_terminal then raise exception 'Invalid news success state'; end if;
    for article in select value from jsonb_array_elements(p_articles)
    loop
      if article ->> 'topicKey' is distinct from current_run.topic_key then
        raise exception 'Invalid news article topic';
      end if;
      article_id := public.upsert_news_article(article);
      if article_id is null then raise exception 'News article not saved'; end if;
      if not (article_id = any(article_ids)) then
        article_ids := array_append(article_ids, article_id);
      end if;
    end loop;
    if public.complete_news_ingestion(p_correlation_id, cardinality(article_ids)) is not true then
      raise exception 'News completion not recorded';
    end if;
    result := jsonb_build_object('outcome', 'completed', 'articleCount', cardinality(article_ids),
      'articleIds', article_ids);
  else
    if jsonb_array_length(p_articles) <> 0 or p_error_code not in (
      'OPENAI_KEY_EXPIRED', 'OPENAI_KEY_INVALID', 'OPENAI_ACCESS_DENIED', 'OPENAI_QUOTA_EXHAUSTED',
      'OPENAI_RATE_LIMITED', 'OPENAI_TIMEOUT', 'OPENAI_UNAVAILABLE', 'GENERATION_FAILED'
    ) then
      raise exception 'Invalid news failure state';
    end if;
    if public.fail_news_ingestion(p_correlation_id, p_error_code) is not true then
      raise exception 'News failure not recorded';
    end if;
    if not p_terminal then return jsonb_build_object('outcome', 'retryable_failure'); end if;
    perform public.record_news_ingestion_dead_letter(
      p_message_id, event_key, p_payload, p_delivery_count, p_error_code
    );
    result := jsonb_build_object('outcome', 'failed', 'articleCount', 0, 'errorCode', p_error_code);
  end if;

  perform public.record_news_ingestion_processed(p_message_id, event_key, result);
  return result;
end;
$$;

revoke all on function public.reserve_news_ingestion_v2(uuid, text, text, integer, text)
  from public, anon, authenticated;
revoke all on function public.finish_news_ingestion_v2(uuid, integer, text, integer, jsonb, jsonb, text, boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_news_ingestion_v2(uuid, text, text, integer, text)
  to service_role;
grant execute on function public.finish_news_ingestion_v2(uuid, integer, text, integer, jsonb, jsonb, text, boolean)
  to service_role;
