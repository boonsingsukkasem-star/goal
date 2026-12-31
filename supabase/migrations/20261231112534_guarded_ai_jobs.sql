-- Fence all writes by both generation (a new reservation) and attempt
-- (a worker reclaiming a lease). Existing rows start at zero.
alter table public.ai_match_analyses add column worker_attempt integer not null default 0
  check (worker_attempt >= 0);
alter table public.ai_comparisons add column worker_attempt integer not null default 0
  check (worker_attempt >= 0);

-- A repeated request after queue retention expired can still recover the same
-- generation without charging again, even after the old outbox row was purged.
-- Only called with a locked, server-owned row inside a reservation.
create function app_private.recover_ai_handoff(p_kind text, p_row jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  match_job boolean := p_kind = 'analyze-match';
  job_key text := (case when match_job then 'ai-analysis:' else 'ai-comparison:' end)
    || (p_row->>'id') || ':' || (p_row->>'generation_id') || ':v1';
  job jsonb;
begin
  job := jsonb_build_object(
    'schemaVersion',1,'type',p_kind,'generationId',p_row->>'generation_id',
    'language',p_row->>'language','correlationId',gen_random_uuid(),
    'requestedAt',app_private.iso_utc(now())
  ) || case when match_job then jsonb_build_object(
    'analysisId',p_row->>'id','fixtureId',p_row->'fixture_id',
    'sourceUpdatedAt',app_private.iso_utc((p_row->>'source_updated_at')::timestamptz)
  ) else jsonb_build_object(
    'comparisonId',p_row->>'id','entityType',p_row->>'entity_type',
    'leftId',p_row->'left_id','rightId',p_row->'right_id',
    'sourceFingerprint',p_row->>'source_fingerprint'
  ) end;
  insert into app_private.outbox_events as event(topic,event_key,schema_version,payload)
  values ('ai-analysis',job_key,1,job)
  on conflict (topic,event_key,schema_version) do update set
    published_at=null,queue_message_id=null,available_at=now(),last_error=null,
    publish_attempts=0,payload=excluded.payload
  where event.published_at <= now() - interval '24 hours';
end;
$$;
revoke all on function app_private.recover_ai_handoff(text,jsonb) from public,anon,authenticated;

-- Preserve the deployed signatures, grants, validation, snapshots and quota
-- logic. Lock by the same unique key before the first SELECT, when there may
-- not yet be a row on which SELECT FOR UPDATE can take a lock.
do $migration$
declare
  item record;
  definition text;
  anchor text;
  lock_sql text;
  reuse_sql text;
begin
  for item in select * from (values
    ('public.reserve_ai_match_analysis(bigint,uuid,text,text,integer,timestamptz,jsonb)'::regprocedure,
      'analyze-match', $key$'match:' || p_fixture_id || ':' || p_language || ':latest'$key$, false),
    ('public.reserve_system_ai_match_analysis(bigint,text,text,text,integer,bigint[],timestamptz,jsonb)'::regprocedure,
      'analyze-match', $key$'match:' || p_fixture_id || ':' || p_language || ':' || p_trigger_key$key$, true),
    ('public.reserve_ai_comparison(uuid,text,bigint,bigint,text,text,integer,jsonb,jsonb)'::regprocedure,
      'compare-entities', $key$'compare:' || p_user_id || ':' || p_entity_type || ':' || p_left_id || ':' || p_right_id || ':' || p_language$key$, false)
  ) as funcs(signature,kind,lock_key,automatic)
  loop
    definition := pg_get_functiondef(item.signature);
    anchor := case when item.kind='analyze-match'
      then 'select coalesce(provider_last_processed_at, updated_at)'
      else 'select * into existing from public.ai_comparisons' end;
    lock_sql := 'perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('
      || item.lock_key || ', 8521));';
    reuse_sql := format($reuse$
      if existing.status in ('queued','running') and existing.updated_at <= now() - interval '24 hours' then
        perform app_private.recover_ai_handoff(%L, to_jsonb(existing));
      end if;
    $reuse$, item.kind);
    if strpos(definition,anchor)=0
      or strpos(definition,'generation_id = excluded.generation_id')=0
      or strpos(definition,'select coalesce(request_count, 0) into usage_count')=0
      or strpos(definition,$state$existing.status in ('queued', 'running', 'completed')$state$)=0 then
      raise exception 'Unexpected AI reservation definition for %', item.signature;
    end if;
    definition := replace(definition,anchor,lock_sql || E'\n  ' || anchor);
    definition := replace(definition,'generation_id = excluded.generation_id',
      'generation_id = excluded.generation_id, worker_attempt = 0');
    definition := replace(definition,'select coalesce(request_count, 0) into usage_count',
      reuse_sql || 'select coalesce(request_count, 0) into usage_count');
    if item.automatic then
      -- Failure is terminal for the automatic milestone. A manual analysis
      -- uses the separate 'latest' reservation and remains available.
      definition := replace(definition,$state$existing.status in ('queued', 'running', 'completed')$state$,
        $state$existing.status in ('queued', 'running', 'completed', 'failed')$state$);
    end if;
    execute definition;
  end loop;
end;
$migration$;

-- Older workers retain their original RPC shapes during rollout. Only queued
-- work and expired running leases are eligible for either version.
create or replace function public.claim_ai_match_analysis(
  p_analysis_id uuid, p_generation_id uuid, p_source_updated_at timestamptz
) returns table (input_snapshot jsonb)
language sql security definer set search_path = ''
as $$
  update public.ai_match_analyses a
    set status='running',error_code=null,worker_attempt=a.worker_attempt+1
    where a.id=p_analysis_id and a.generation_id=p_generation_id
      and date_trunc('milliseconds',a.source_updated_at)=date_trunc('milliseconds',p_source_updated_at)
      and (a.status='queued' or (a.status='running' and a.updated_at < now()-interval '5 minutes'))
    returning a.input_snapshot;
$$;
create or replace function public.claim_ai_comparison(
  p_comparison_id uuid, p_generation_id uuid, p_source_fingerprint text
) returns table (entity_type text,language text,left_snapshot jsonb,right_snapshot jsonb)
language sql security definer set search_path = ''
as $$
  update public.ai_comparisons c
    set status='running',error_code=null,worker_attempt=c.worker_attempt+1
    where c.id=p_comparison_id and c.generation_id=p_generation_id
      and c.source_fingerprint=p_source_fingerprint
      and (c.status='queued' or (c.status='running' and c.updated_at < now()-interval '5 minutes'))
    returning c.entity_type,c.language,c.left_snapshot,c.right_snapshot;
$$;

-- A missing or superseded job is safe to acknowledge. An active lease is
-- different: a redelivery after a lost write still needs to be retried.
create function public.claim_ai_job_v2(p_job jsonb) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  match_job boolean := p_job->>'type'='analyze-match';
  job_id uuid;
  generation uuid := (p_job->>'generationId')::uuid;
  job_status text;
  last_update timestamptz;
  claimed jsonb;
begin
  if match_job then
    job_id := (p_job->>'analysisId')::uuid;
    select status,updated_at into job_status,last_update from public.ai_match_analyses
      where id=job_id and generation_id=generation and fixture_id=(p_job->>'fixtureId')::bigint
        and language=p_job->>'language'
        and date_trunc('milliseconds',source_updated_at)
          = date_trunc('milliseconds',(p_job->>'sourceUpdatedAt')::timestamptz)
      for update;
  elsif p_job->>'type'='compare-entities' then
    job_id := (p_job->>'comparisonId')::uuid;
    select status,updated_at into job_status,last_update from public.ai_comparisons
      where id=job_id and generation_id=generation and language=p_job->>'language'
        and entity_type=p_job->>'entityType' and left_id=(p_job->>'leftId')::bigint
        and right_id=(p_job->>'rightId')::bigint and source_fingerprint=p_job->>'sourceFingerprint'
      for update;
  else
    raise exception 'Invalid AI job type';
  end if;
  if job_status is null then return jsonb_build_object('outcome','superseded'); end if;
  if job_status in ('completed','failed') then return jsonb_build_object('outcome','already_finished'); end if;
  if job_status='running' and last_update >= now()-interval '5 minutes' then
    return jsonb_build_object('outcome','in_progress');
  end if;

  if match_job then
    update public.ai_match_analyses a set status='running',error_code=null,worker_attempt=a.worker_attempt+1
      where a.id=job_id returning jsonb_build_object('outcome','claimed','attempt',a.worker_attempt,
        'input_snapshot',a.input_snapshot) into strict claimed;
  else
    update public.ai_comparisons c set status='running',error_code=null,worker_attempt=c.worker_attempt+1
      where c.id=job_id returning jsonb_build_object('outcome','claimed','attempt',c.worker_attempt,
        'left_snapshot',c.left_snapshot,'right_snapshot',c.right_snapshot) into strict claimed;
  end if;
  return claimed;
end;
$$;

create function public.finish_ai_job_v2(
  p_job jsonb,p_attempt integer,p_message_id text,p_delivery_count integer,
  p_generation jsonb,p_error_code text,p_terminal boolean
) returns text
language plpgsql security invoker set search_path = ''
as $$
declare
  match_job boolean := p_job->>'type'='analyze-match';
  job_id uuid;
  generation uuid := (p_job->>'generationId')::uuid;
  job_status text;
  job_attempt integer;
  stored_error text;
  next_status text;
  event_key text;
begin
  if match_job then
    job_id := (p_job->>'analysisId')::uuid;
    select status,worker_attempt,error_code into job_status,job_attempt,stored_error
      from public.ai_match_analyses
      where id=job_id and generation_id=generation and fixture_id=(p_job->>'fixtureId')::bigint
        and language=p_job->>'language'
        and date_trunc('milliseconds',source_updated_at)
          = date_trunc('milliseconds',(p_job->>'sourceUpdatedAt')::timestamptz)
      for update;
  elsif p_job->>'type'='compare-entities' then
    job_id := (p_job->>'comparisonId')::uuid;
    select status,worker_attempt,error_code into job_status,job_attempt,stored_error
      from public.ai_comparisons
      where id=job_id and generation_id=generation and language=p_job->>'language'
        and entity_type=p_job->>'entityType' and left_id=(p_job->>'leftId')::bigint
        and right_id=(p_job->>'rightId')::bigint and source_fingerprint=p_job->>'sourceFingerprint'
      for update;
  else
    raise exception 'Invalid AI job type';
  end if;
  if job_status is null or job_attempt is distinct from p_attempt then return 'stale_attempt'; end if;
  if job_status in ('completed','failed') then return 'already_finished'; end if;
  if job_status='queued' and p_terminal is false and stored_error=p_error_code then
    return 'queued'; -- lost response after recording a transient failure
  end if;
  if job_status<>'running' or p_attempt<1 then return 'stale_attempt'; end if;
  if p_terminal is null or (p_error_code is null and
     (p_terminal or jsonb_typeof(p_generation->'content') is distinct from 'object'
       or nullif(p_generation->>'model','') is null or nullif(p_generation->>'responseId','') is null))
    or (p_error_code is not null and (p_generation is not null or p_error_code not in (
      'OPENAI_KEY_EXPIRED','OPENAI_KEY_INVALID','OPENAI_ACCESS_DENIED','OPENAI_QUOTA_EXHAUSTED',
      'OPENAI_RATE_LIMITED','OPENAI_TIMEOUT','OPENAI_UNAVAILABLE','GENERATION_FAILED'
    ))) then
    raise exception 'Invalid AI job outcome';
  end if;

  next_status := case when p_error_code is null then 'completed'
    when p_terminal then 'failed' else 'queued' end;
  if match_job then
    update public.ai_match_analyses set status=next_status,error_code=p_error_code,
      result=p_generation->'content',model=p_generation->>'model',
      input_tokens=(p_generation->>'inputTokens')::integer,output_tokens=(p_generation->>'outputTokens')::integer,
      provider_response_id=p_generation->>'responseId',
      generated_at=case when next_status='completed' then now() end
      where id=job_id;
  else
    update public.ai_comparisons set status=next_status,error_code=p_error_code,
      result=p_generation->'content',model=p_generation->>'model',
      input_tokens=(p_generation->>'inputTokens')::integer,output_tokens=(p_generation->>'outputTokens')::integer,
      provider_response_id=p_generation->>'responseId'
      where id=job_id;
  end if;
  if not found then raise exception 'AI job transition failed'; end if;
  if next_status='failed' then
    event_key := (case when match_job then 'ai-analysis:' else 'ai-comparison:' end)
      || job_id::text || ':' || generation::text;
    perform public.record_ai_analysis_dead_letter(p_message_id,event_key,p_job,p_delivery_count,p_error_code);
  end if;
  return next_status;
end;
$$;

revoke all on function public.claim_ai_job_v2(jsonb) from public,anon,authenticated;
revoke all on function public.finish_ai_job_v2(jsonb,integer,text,integer,jsonb,text,boolean) from public,anon,authenticated;
grant execute on function public.claim_ai_job_v2(jsonb) to service_role;
grant execute on function public.finish_ai_job_v2(jsonb,integer,text,integer,jsonb,text,boolean) to service_role;
