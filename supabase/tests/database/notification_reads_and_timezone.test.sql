begin;
insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  id::text || '@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
from unnest(array['55555555-5555-4555-8555-555555555571',
  '55555555-5555-4555-8555-555555555572']::uuid[]) as u(id);

insert into public.notifications (id,user_id,category,title,body,status,dedup_key) values
('10000000-ffff-4444-8888-000000000071','55555555-5555-4555-8555-555555555571','goal','Goal','1-0','sent','test-read-1'),
('10000000-ffff-4444-8888-000000000072','55555555-5555-4555-8555-555555555572','goal','Goal','2-0','sent','test-read-2');

do $test$
begin
  if has_function_privilege('anon','public.mark_my_notification_read(uuid)','execute')
    or has_column_privilege('anon','public.notifications','read_at','update')
    or has_column_privilege('authenticated','public.notifications','status','update')
    or has_column_privilege('authenticated','public.notifications','user_id','update')
    or has_column_privilege('authenticated','public.notification_preferences','timezone_is_manual','update')
  then raise exception 'Incorrect notification grants'; end if;
end;
$test$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555571', true);
do $test$
declare
  own uuid := '10000000-ffff-4444-8888-000000000071';
  other uuid := '10000000-ffff-4444-8888-000000000072';
  first_read timestamptz;
begin
  if public.mark_my_notification_read(other) is not null then raise exception 'Cross-user update'; end if;
  update public.notifications set read_at=now() where id=other;
  if found then raise exception 'Other user writable'; end if;
  first_read := public.mark_my_notification_read(own);
  if first_read is null or first_read is distinct from public.mark_my_notification_read(own)
  then raise exception 'Read timestamp missing or unstable'; end if;
  update public.notifications set read_at=null where id=own;
  if found then raise exception 'Cannot reset a read'; end if;
  if not exists(select from public.notifications where id=own and read_at=first_read and status='sent')
  then raise exception 'Delivery status was overwritten'; end if;

  perform public.register_my_push_device('ExpoPushToken[testReadInboxFirst]','ios','Europe/London');
  if not exists(select from public.notification_preferences where timezone='Europe/London')
  then raise exception 'Initial device timezone did not become the default'; end if;
  update public.notification_preferences set timezone='Asia/Tokyo' where user_id=auth.uid();
  perform public.register_my_push_device('ExpoPushToken[testReadInboxFirst]','ios','Europe/Paris');
  if not exists(select from public.notification_preferences where timezone='Asia/Tokyo' and timezone_is_manual)
  then raise exception 'A device overwrote manually selected quiet hours'; end if;
end;
$test$;

select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555572', true);
do $test$
begin
  if not exists(select from public.notifications where id='10000000-ffff-4444-8888-000000000072' and read_at is null)
  then raise exception 'Second user read status changed'; end if;
  update public.notifications set read_at='1999-01-01T00:00:00Z' where id='10000000-ffff-4444-8888-000000000072';
  if not exists(select from public.notifications where id='10000000-ffff-4444-8888-000000000072' and read_at=now())
  then raise exception 'Client supplied an arbitrary timestamp'; end if;
end;
$test$;
reset role;
rollback;
