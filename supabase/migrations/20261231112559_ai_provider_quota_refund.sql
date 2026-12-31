-- Preserve the exact UTC usage bucket for each new user-requested generation.
-- Existing rows have an unknown reservation date and must not be back-credited.
set local lock_timeout = '5s';
alter table public.ai_match_analyses add column quota_reserved_on date;
alter table public.ai_comparisons add column quota_reserved_on date;

create function app_private.ai_quota_reservation()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid;
begin
  if tg_table_name = 'ai_match_analyses' then
    owner_id := new.requested_by;
  else
    owner_id := new.user_id;
  end if;
  if tg_op = 'INSERT' or new.generation_id is distinct from old.generation_id then
    new.quota_reserved_on := case when owner_id is not null and new.status = 'queued'
      then (now() at time zone 'utc')::date end;
  elsif old.quota_reserved_on is not null and owner_id is not null
    and old.status = 'running' and new.status = 'failed'
    and new.error_code in ('OPENAI_ACCESS_DENIED','OPENAI_KEY_INVALID',
                           'OPENAI_KEY_EXPIRED','OPENAI_QUOTA_EXHAUSTED') then
    -- The provider refused the request. An ambiguous timeout or a malformed
    -- model response is not evidence that no generation happened.
    update public.ai_daily_usage set request_count = request_count - 1
      where user_id = owner_id and usage_date = old.quota_reserved_on and request_count > 0;
    new.quota_reserved_on := null;
  end if;
  return new;
end;
$$;

revoke all on function app_private.ai_quota_reservation() from public, anon, authenticated;
create trigger ai_match_quota_reservation before insert or update of generation_id,status
  on public.ai_match_analyses for each row execute function app_private.ai_quota_reservation();
create trigger ai_comparison_quota_reservation before insert or update of generation_id,status
  on public.ai_comparisons for each row execute function app_private.ai_quota_reservation();
