begin;
insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
  id::text || '@example.invalid','','{"provider":"email","providers":["email"]}','{}',now(),now()
from unnest(array['55555555-5555-4555-8555-555555555581',
  '55555555-5555-4555-8555-555555555582']::uuid[]) as u(id);

set local role service_role;
do $test$
declare
  owner_id uuid := '55555555-5555-4555-8555-555555555581';
  other_id uuid := '55555555-5555-4555-8555-555555555582';
  msg uuid;
  device uuid;
  seen timestamptz := now() - interval '1 hour';
  scenario text;
  active boolean;
begin
  if has_table_privilege('anon','public.notification_deliveries','insert')
    or has_table_privilege('authenticated','public.notification_deliveries','update')
    then raise exception 'Delivery evidence must be service-only'; end if;

  insert into public.notifications(user_id,category,title,body,status,dedup_key)
    values(owner_id,'goal','Goal','1-0','sent','delivery-guard') returning id into msg;
  foreach scenario in array array['rejected','unregistered','switched','refreshed','unrelated','legacy']
  loop
    insert into public.push_devices(user_id,expo_push_token,platform,device_timezone,last_seen_at)
      values(owner_id,'ExpoPushToken[receiptGuard' || scenario || ']','ios','Asia/Bangkok',seen)
      returning id into device;
    if scenario = 'rejected' then
      insert into public.notification_deliveries(notification_id,device_id,device_last_seen_at,ticket_status,error_code)
        values(msg,device,seen,'error','DeviceNotRegistered');
    else
      insert into public.notification_deliveries(notification_id,device_id,device_last_seen_at,ticket_status,expo_ticket_id)
        values(msg,device,case when scenario <> 'legacy' then seen end,'ok','test-'||scenario);
      if scenario = 'refreshed' then
        update public.push_devices set last_seen_at=now() where id=device;
      elsif scenario = 'switched' then
        update public.push_devices set user_id=other_id where id=device;
      end if;
      update public.notification_deliveries
      set receipt_status='error', receipt_checked_at=now(),
        error_code=case when scenario='unrelated' then 'MessageTooBig' else 'DeviceNotRegistered' end
      where notification_id=msg and device_id=device;
    end if;
    select enabled and invalidated_at is null into active from public.push_devices where id=device;
    if active is distinct from (scenario in ('switched','refreshed','unrelated','legacy'))
      then raise exception 'Wrong registration invalidated for %',scenario; end if;
  end loop;
end;
$test$;
reset role;

-- A lost response must be cancellable without knowing the server's device ID.
set local role authenticated;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555581',true);
do $test$
declare
  late uuid := '56000000-0000-4000-8000-000000000001';
  stale uuid := '56000000-0000-4000-8000-000000000002';
  current_attempt uuid := '56000000-0000-4000-8000-000000000003';
  rejected uuid := '56000000-0000-4000-8000-000000000004';
  old_build uuid := '56000000-0000-4000-8000-000000000005';
begin
  if has_function_privilege('anon','public.cancel_my_push_registration(uuid)','execute')
    or has_function_privilege('anon','public.register_my_push_device_attempt(uuid,text,text,text)','execute')
    then raise exception 'Anonymous registration access'; end if;
  perform public.cancel_my_push_registration(late);
  if exists(select from public.register_my_push_device_attempt(late,'ExpoPushToken[testLate]','ios','Asia/Bangkok'))
    then raise exception 'Late registration survived cancellation'; end if;
  perform public.register_my_push_device_attempt(stale,'ExpoPushToken[testCurrent]','ios','Asia/Bangkok');
  perform public.register_my_push_device_attempt(current_attempt,'ExpoPushToken[testCurrent]','ios','Asia/Bangkok');
  perform public.cancel_my_push_registration(stale);
  perform public.register_my_push_device_attempt(rejected,'ExpoPushToken[testRejected]','ios','Asia/Bangkok');
  perform public.cancel_my_push_registration(rejected);
  perform public.cancel_my_push_registration(rejected);
  perform public.register_my_push_device_attempt(old_build,'ExpoPushToken[testLegacy]','ios','Asia/Bangkok');
  perform public.register_my_push_device('ExpoPushToken[testLegacy]','ios','Asia/Bangkok');
  perform public.cancel_my_push_registration(old_build);
  perform set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555582',true);
  if public.cancel_my_push_registration(current_attempt) is distinct from true
    then raise exception 'Cross-account cancellation leaked registration'; end if;
end;
$test$;
reset role;
do $test$
begin
  if (select count(*) from public.push_devices where enabled and expo_push_token in
    ('ExpoPushToken[testCurrent]','ExpoPushToken[testLegacy]')) <> 2
    or not exists (select from public.push_devices where not enabled and expo_push_token='ExpoPushToken[testRejected]')
    or exists (select from public.push_devices where expo_push_token='ExpoPushToken[testLate]')
    then raise exception 'Wrong device state after cancelling registration'; end if;
end;
$test$;
rollback;
