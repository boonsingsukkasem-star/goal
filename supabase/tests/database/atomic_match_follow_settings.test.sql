begin;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  id::text || '@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
from unnest(array['55555555-5555-4555-8555-555555555581',
  '55555555-5555-4555-8555-555555555582']::uuid[]) as u(id);

insert into public.football_leagues (id, name) values (610008001, 'Follow Settings League');
insert into public.football_seasons (id, league_id, name) values (610008002, 610008001, '2026');
insert into public.football_fixtures (id, league_id, season_id, state_id, state_code, state_name, name, starts_at, is_live)
values (610008003, 610008001, 610008002, 1, 'NS', 'Not started', 'Follow settings', now()+interval '1 day', false);

do $test$
begin
  if has_function_privilege('anon', 'public.set_my_match_follow(bigint,boolean,boolean,boolean)', 'execute')
    or has_function_privilege('authenticated', 'public.set_match_follow(uuid,bigint,boolean,boolean,boolean)', 'execute')
    or not has_function_privilege('service_role', 'public.set_match_follow(uuid,bigint,boolean,boolean,boolean)', 'execute')
  then raise exception 'Unexpected match follow permissions'; end if;
end;
$test$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555581', true);
do $test$
declare
  saved record;
  fid bigint := 610008003;
begin
  select * into strict saved from public.set_my_match_follow(fid, true);
  if not saved.notifications_enabled or saved.live_alerts_during_quiet_hours
  then raise exception 'A new follow must use the default settings'; end if;

  -- Two devices submit separate edits based on the same original row.
  perform public.set_my_match_follow(fid, true, p_notifications_enabled => false);
  select * into strict saved from public.set_my_match_follow(fid, true, p_live_alerts_during_quiet_hours => true);
  if saved.notifications_enabled or not saved.live_alerts_during_quiet_hours
  then raise exception 'The quiet-hours edit overwrote the first device'; end if;

  select * into strict saved from public.set_my_match_follow(fid, true);
  if saved.notifications_enabled or not saved.live_alerts_during_quiet_hours
  then raise exception 'A repeated follow reset preferences'; end if;
  select * into strict saved from public.set_my_match_follow(fid, true, p_notifications_enabled => true);
  if not saved.notifications_enabled or not saved.live_alerts_during_quiet_hours
  then raise exception 'Re-enabling alerts reset quiet hours'; end if;
  select * into strict saved from public.set_my_match_follow(fid, true, p_live_alerts_during_quiet_hours => false);
  if not saved.notifications_enabled or saved.live_alerts_during_quiet_hours
  then raise exception 'Explicit false must update the stored setting'; end if;
end;
$test$;

select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555582', true);
do $test$
declare saved record;
begin
  if exists(select 1 from public.match_follows where fixture_id=610008003)
  then raise exception 'A second user can see another user''s follow'; end if;
  select * into strict saved from public.set_my_match_follow(610008003, true, p_notifications_enabled => false);
  if saved.notifications_enabled or saved.live_alerts_during_quiet_hours
  then raise exception 'Partial insert failed'; end if;
  perform public.set_my_match_follow(610008003, false);
end;
$test$;
reset role;

do $test$
begin
  if (select count(*) from public.match_follows where fixture_id=610008003) <> 1
    or not exists(select 1 from public.match_follows where fixture_id=610008003
      and user_id='55555555-5555-4555-8555-555555555581'
      and notifications_enabled and not live_alerts_during_quiet_hours)
  then raise exception 'One account changed or deleted another account''s follow'; end if;
end;
$test$;

rollback;
