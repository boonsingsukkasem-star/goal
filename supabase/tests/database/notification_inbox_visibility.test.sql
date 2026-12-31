begin;
insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  id::text || '@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
from unnest(array['55555555-5555-4555-8555-555555555571',
  '55555555-5555-4555-8555-555555555572']::uuid[]) as u(id);

-- Disposable test project only. Nothing here should reach real delivery workers.
insert into public.news_articles(id,language,topic_key,category,headline,summary,summary_bullets,
  primary_url,source_fingerprint,source_count,importance,confidence,model,search_response_id,summary_response_id)
values ('22222222-2222-4222-8222-222222222271','th','test-visibility','general','Test','Test','["Test"]',
  'https://example.invalid/test',repeat('a',64),1,80,0.9,'test','test','test');

insert into public.notifications(id,user_id,category,title,body,dedup_key,status,error_code,created_at,data)
select ('11111111-1111-4111-8111-'||lpad(n::text,12,'0'))::uuid,
  ('55555555-5555-4555-8555-55555555557'||case when k='other' then '2' else '1' end)::uuid,
  case when article is null then 'goal' else 'breaking_news' end,'Test','Test',k,s,code,now()-interval '2 hours',
  case when article is null then '{}'::jsonb else jsonb_build_object('articleId',article) end
from (values
  (1,'waiting','pending',null,null),
  (2,'queued','queued',null,null),
  (3,'sending','sending',null,null),
  (4,'disabled','suppressed','PREFERENCE_DISABLED',null),
  (5,'obsolete','suppressed','OBSOLETE',null),
  (6,'unknown','failed','DELIVERY_FAILED',null),
  (7,'other','sent',null,null),
  (8,'expired','sent',null,null),
  (9,'phone','sent',null,null),
  (10,'in-app','suppressed','NO_DEVICE',null),
  (11,'unconfigured','suppressed','PUSH_NOT_CONFIGURED',null),
  (12,'rejected','failed','EXPO_REJECTED',null),
  (13,'story','sent',null,'22222222-2222-4222-8222-222222222271'),
  (14,'broken','sent',null,'invalid'),
  (15,'removed','suppressed','NEWS_OBSOLETE','22222222-2222-4222-8222-222222222271')
) as sample(n,k,s,code,article);
update public.notifications set expires_at=now()-interval '1 minute' where dedup_key='expired'
  and user_id='55555555-5555-4555-8555-555555555571';

set local role authenticated;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555571',true);
do $test$
begin
  if (select array_agg(dedup_key order by dedup_key) from public.notifications)
    is distinct from array['in-app','phone','rejected','story','unconfigured']
  then raise exception 'Unexpected initial inbox'; end if;
  if public.mark_my_notification_read('11111111-1111-4111-8111-000000000001') is not null
    or public.mark_my_notification_read('11111111-1111-4111-8111-000000000007') is not null
    or public.mark_my_notification_read('11111111-1111-4111-8111-000000000010') is distinct from now()
  then raise exception 'Incorrect mark-read scope'; end if;
end;
$test$;
reset role;
update public.news_articles set status='retracted' where id='22222222-2222-4222-8222-222222222271';
update public.notifications set status='suppressed',error_code='NO_DEVICE'
  where id='11111111-1111-4111-8111-000000000001';
update public.notifications set status='sent',sent_at=now()-interval '1 second',error_code=null
  where id='11111111-1111-4111-8111-000000000012';
update public.notifications set status='suppressed',error_code='PREFERENCE_DISABLED'
  where id='11111111-1111-4111-8111-000000000009';
set local role authenticated;
do $test$
begin
  if (select array_agg(dedup_key order by dedup_key) from public.notifications)
    is distinct from array['in-app','rejected','unconfigured','waiting']
    or exists(select from public.notifications where inbox_at is distinct from now())
    or exists(select from public.notifications where dedup_key='waiting' and read_at is not null)
    or public.mark_my_notification_read('11111111-1111-4111-8111-000000000013') is not null
  then raise exception 'Late delivery, retry or withdrawal mismatch'; end if;
end;
$test$;
reset role;
rollback;
