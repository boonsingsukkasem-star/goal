-- Read-only worker outcomes. A single topic job can publish in both languages.
-- Never return raw provider errors, which may contain account information.
with recent as (
  select correlation_id, status, updated_at, article_count,
    case
      when status <> 'failed' then null
      when error_code = 'OPENAI_KEY_EXPIRED' or error_code ~* 'expired_secret_key'
        then 'OPENAI_KEY_EXPIRED'
      when error_code = 'OPENAI_KEY_INVALID' or error_code ~* 'invalid_api_key'
        then 'OPENAI_KEY_INVALID'
      when error_code ~* 'no credits remaining|exceeded your current quota|insufficient.?(quota|credits)|credit_balance_exhausted|billing_hard_limit_reached|OPENAI_QUOTA_EXHAUSTED'
        then 'OPENAI_QUOTA_EXHAUSTED'
      when error_code in ('OPENAI_ACCESS_DENIED', 'OPENAI_RATE_LIMITED', 'OPENAI_UNAVAILABLE', 'OPENAI_TIMEOUT')
        then error_code
      else 'GENERATION_FAILED'
    end as failure
  from public.news_ingestion_runs
  where updated_at >= now() - interval '36 hours'
), published as (
  select language, max(discovered_at) as latest
  from public.news_articles
  where status = 'published' and expires_at > now()
  group by language
)
select
  (max(updated_at) at time zone 'Asia/Bangkok') as last_worker_update_bangkok,
  (select status from recent order by updated_at desc, correlation_id desc limit 1) as last_worker_status,
  count(*) filter (where status = 'running') as running,
  count(*) filter (where status = 'completed') as completed,
  count(*) filter (where status = 'failed') as failed,
  count(*) filter (where status = 'budget_exhausted') as budget_exhausted,
  coalesce(sum(article_count) filter (where status = 'completed'), 0) as articles_processed,
  (max(updated_at) filter (where status = 'failed') at time zone 'Asia/Bangkok') as last_failure_bangkok,
  (select failure from recent where failure is not null order by updated_at desc, correlation_id desc limit 1) as last_failure,
  (select latest at time zone 'Asia/Bangkok' from published where language = 'th') as last_th_bangkok,
  (select latest at time zone 'Asia/Bangkok' from published where language = 'en') as last_en_bangkok
from recent;
