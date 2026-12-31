begin;

-- All rows are transient, no queue or push API calls from this test.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('55555555-5555-4555-8555-555555555551',
  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  'notification-schedule@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now());

insert into public.football_leagues (id, name) values (610005001, 'Notification League');
insert into public.football_seasons (id, league_id, name) values (610005002, 610005001, '2026');
insert into public.football_fixtures (id, league_id, season_id, state_id, state_name, state_code, name, starts_at, is_live)
values (610005003, 610005001, 610005002, 1, 'Not started', 'NS', 'Notification Test', now()+interval '26 hours', false);
insert into public.match_follows(user_id, fixture_id, notifications_enabled)
values ('55555555-5555-4555-8555-555555555551',610005003,true);

do $test$
declare
  uid uuid := '55555555-5555-4555-8555-555555555551';
  fid bigint := 610005003;
  target public.notifications;
begin
  if has_function_privilege('anon', 'public.notification_fixture_schedule(bigint)', 'execute')
    or has_function_privilege('authenticated', 'public.next_notification_dispatch_at()', 'execute')
    or not has_function_privilege('service_role', 'public.notification_fixture_schedule(bigint)', 'execute')
    or not has_function_privilege('service_role', 'public.next_notification_dispatch_at()', 'execute')
  then raise exception 'Only the worker may query notification schedules'; end if;

  if not exists (select 1 from public.notification_fixture_schedule(null) s where s.fixture_id=fid)
    or not exists (select 1 from public.notification_fixture_schedule(fid) s where s.fixture_id=fid)
  then raise exception 'Missed next-day kickoff'; end if;
  if public.stage_fixture_notifications(fid) <> 0 then raise exception 'Premature reminder'; end if;
  update public.football_fixtures set state_code='PST', starts_at=now()+interval '15 minutes' where id=fid;
  if exists (select 1 from public.notification_fixture_schedule(fid))
    or public.stage_fixture_notifications(fid) <> 0
  then raise exception 'Postponed games must not trigger reminders'; end if;
  update public.football_fixtures set state_code='NS' where id=fid;
  update public.notification_preferences set quiet_hours_enabled=true, timezone='UTC',
    quiet_hours_start=(timezone('UTC',now())-interval '1 hour')::time,
    quiet_hours_end=(timezone('UTC',now())+interval '1 hour')::time
  where user_id=uid;
  if public.stage_fixture_notifications(fid) <> 0 then raise exception 'Quiet hours outlast kickoff'; end if;
  update public.notification_preferences set quiet_hours_enabled=false where user_id=uid;
  update public.football_fixtures set starts_at=now()+interval '7 minutes' where id=fid;
  if public.stage_fixture_notifications(fid) <> 1 or public.stage_fixture_notifications(fid) <> 0
  then raise exception 'Late follow should stage one reminder'; end if;
  select * into strict target from public.notifications where user_id=uid;
  if target.title like '%15%' or public.next_notification_dispatch_at() is null
  then raise exception 'Wrong late reminder or no dispatch'; end if;
  update public.notifications set status='queued' where id=target.id;
  update public.football_fixtures set starts_at=now()+interval '2 hours' where id=fid;
  if exists(select 1 from public.claim_notification(target.id,target.generation_id))
  then raise exception 'Kickoff changed after enqueue'; end if;
  if (select status from public.notifications where id=target.id) <> 'suppressed'
  then raise exception 'Obsolete kickoff should be marked suppressed'; end if;
  update public.football_fixtures set starts_at=now()+interval '15 minutes' where id=fid;
  if public.stage_fixture_notifications(fid) <> 1 then raise exception 'Lost replacement reminder'; end if;
  select * into strict target from public.notifications where user_id=uid and status='pending';
  if not exists(select 1 from public.claim_notification(target.id,target.generation_id))
  then raise exception 'Worker may claim the due row before its publish acknowledgement'; end if;
  if exists(select 1 from public.claim_notification(target.id,target.generation_id))
  then raise exception 'Duplicate message should not reclaim delivery'; end if;
  insert into public.notifications(user_id,category,title,body,dedup_key,scheduled_for)
  values(uid,'breaking_news','Test news','News without a fixture','test-news',now()+interval '2 hours')
  returning * into target;
  if exists(select 1 from public.claim_notification(target.id,target.generation_id))
  then raise exception 'Dispatched before the quiet period ended'; end if;
  perform public.reschedule_user_notifications(uid);
  if (select scheduled_for from public.notifications where id=target.id) > now()
  then raise exception 'Changing quiet hours should reschedule news too'; end if;
  update public.match_follows set notifications_enabled=false where user_id=uid;
  if exists(select 1 from public.notification_fixture_schedule(fid))
  then raise exception 'Muted follow was still scheduled'; end if;

  -- Simulate stored event snapshots with a late shootout and a score correction.
  update public.profiles set locale='en-US' where user_id=uid;
  update public.match_follows set notifications_enabled=true where user_id=uid and fixture_id=fid;
  update public.football_fixtures set starts_at=now()-interval '2 hours', state_code='PEN',
    home_score=1,away_score=1 where id=fid;
  insert into public.football_fixture_events (id,fixture_id,type_id,type_code,type_name,minute,extra_minute,info,result)
    values (610005004,fid,1,'GOAL','Normal Goal',45,2,null,'1-0'),
           (610005005,fid,1,'GOAL','Penalty',121,null,'Penalty Shootout',null),
           (610005006,fid,1,'GOAL','Missed Penalty',51,null,null,null);
  if public.stage_fixture_notifications(fid) <> 2 then raise exception 'Expected one goal and full-time'; end if;
  if not exists(select 1 from public.notifications where fixture_id=fid and category='fulltime'
    and title like 'Full-time%' and body='1 - 1 (after penalties)' and data->>'language'='en')
  then raise exception 'Missing localized shootout result'; end if;
  if not exists(select 1 from public.notifications where fixture_id=fid and category='goal'
    and body like '%45+2'' 1-0' and data->>'language'='en')
  then raise exception 'Missing goal score or added time'; end if;
  update public.football_fixture_events set result=null where id=610005004;
  if public.stage_fixture_notifications(fid) <> 0 then raise exception 'Missing score is not a correction'; end if;
  update public.football_fixture_events set result='1-1' where id=610005004;
  if public.stage_fixture_notifications(fid) <> 1 then raise exception 'Expected one verified correction'; end if;
  if not exists (
    select 1 from public.notifications where fixture_id=fid and category='score_correction' and title like 'Score correction%')
  then raise exception 'Missing verified correction'; end if;
end;
$test$;
rollback;
