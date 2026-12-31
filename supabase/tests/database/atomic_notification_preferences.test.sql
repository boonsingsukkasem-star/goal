begin;
-- Run only in an isolated test project. Both users and all deliveries roll back.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  id::text || '@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
from unnest(array['55555555-5555-4555-8555-555555555591',
  '55555555-5555-4555-8555-555555555592']::uuid[]) as u(id);

insert into public.notifications(user_id, category, title, body, dedup_key, scheduled_for)
values ('55555555-5555-4555-8555-555555555591','breaking_news','News','Test','test-pref',now()+interval '2 hours');

-- Force a failure inside the real rescheduler, after the preference update.
create function pg_temp.reject_reschedule() returns trigger language plpgsql as $$
begin
  if new.dedup_key = 'test-pref' and current_setting('goal.fail_test',true) = 'yes' then
    raise exception using errcode='P0091', message='Forced schedule failure';
  end if;
  return new;
end;
$$;
create trigger reject_test_schedule before update of scheduled_for on public.notifications
for each row execute function pg_temp.reject_reschedule();

set local role authenticated;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555591',true);
do $test$
declare
  result jsonb;
  bad jsonb;
begin
  if has_function_privilege('anon','public.update_my_notification_preferences(jsonb)','execute')
    or (select prosecdef from pg_proc where oid='public.update_my_notification_preferences(jsonb)'::regprocedure)
  then raise exception 'Unexpected privileges'; end if;
  perform set_config('goal.fail_test','yes',true);
  begin
    perform public.update_my_notification_preferences('{"goal":false,"quiet_hours_enabled":false}');
    raise exception 'Expected scheduling to fail';
  exception when sqlstate 'P0091' then null;
  end;
  if not exists(select from public.notification_preferences where user_id=auth.uid() and goal and quiet_hours_enabled)
  then raise exception 'Partial update survived scheduling failure'; end if;
  perform set_config('goal.fail_test','no',true);
  result := public.update_my_notification_preferences('{"goal":false,"quiet_hours_enabled":false}');
  if result->>'rescheduled' is distinct from '1'
    or result#>>'{preferences,goal}' is distinct from 'false'
    or result#>>'{preferences,timezone_is_manual}' is distinct from 'false'
  then raise exception 'Preferences and delivery did not update together'; end if;
  perform public.update_my_notification_preferences('{"timezone":"Asia/Tokyo","quiet_hours_start":"21:15"}');
  foreach bad in array array['{"goal":null}'::jsonb,'{"goal":"false"}','{"user_id":"other"}',
    '{"timezone_is_manual":false}','{"quiet_hours_start":"25:00"}','{"timezone":"Bad/Zone"}','[]','{}']
  loop
    begin
      perform public.update_my_notification_preferences(bad);
      raise exception 'Invalid patch accepted: %',bad;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  if not exists(select from public.notification_preferences where user_id=auth.uid()
    and not goal and timezone_is_manual and timezone='Asia/Tokyo' and quiet_hours_start='21:15')
  then raise exception 'Omitted fields or manual timezone lost'; end if;
end;
$test$;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555592',true);
do $test$
begin
  if not exists(select from public.notification_preferences where user_id=auth.uid() and goal and not timezone_is_manual)
  then raise exception 'Another member was changed'; end if;
end;
$test$;
reset role;
-- Pending jobs are intentionally invisible to the inbox owner.
do $test$
begin
  if not exists(select from public.notifications where user_id='55555555-5555-4555-8555-555555555591'
    and dedup_key='test-pref' and scheduled_for<=now())
  then raise exception 'Pending delivery was not rescheduled'; end if;
end;
$test$;
rollback;
