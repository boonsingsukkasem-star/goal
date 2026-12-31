begin;

select plan(20);

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select fan,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
  fan::text || '@example.invalid','','{"provider":"email","providers":["email"]}','{}',now(),now()
from unnest(array['acf64161-18b4-47db-8086-311334440001','acf64161-18b4-47db-8086-311334440002']::uuid[]) fan;
insert into public.football_leagues(id,name) values (99004201,'Changing source');
insert into public.football_seasons(id,league_id,name) values (99004202,99004201,'2026');
insert into public.football_fixtures(id,league_id,season_id,state_id,name,starts_at,provider_last_processed_at)
values (99004203,99004201,99004202,5,'Home vs Away',now(),now());

set local role service_role;

-- Match results are shared. A different fan cannot replace the paid generation.
create temp table booked_match as select * from public.reserve_ai_match_analysis(
  99004203,'acf64161-18b4-47db-8086-311334440001','th','v1',1,now(),'{"id":99004203}');
create temp table original_match as select payload as job from app_private.outbox_events
  where payload->>'analysisId'=(select analysis_id::text from booked_match);
select is((select reservation_outcome from public.reserve_ai_match_analysis(
  99004203,'acf64161-18b4-47db-8086-311334440002','th','v1',1,now(),'{"id":99004203}')),
  'reused','the same source can still share the active match for free');
update public.football_fixtures set provider_last_processed_at=now()+interval '1 second' where id=99004203;
create temp table changed_match as select * from public.reserve_ai_match_analysis(
  99004203,'acf64161-18b4-47db-8086-311334440002','th','v1',1,now()+interval '1 second',
  '{"id":99004203,"revision":2}');
select ok((select reservation_outcome='source_busy' and analysis_id is null and source_updated_at is null
  and analysis_status is null and not should_enqueue from changed_match),
  'queued match revision cannot be advertised as the new revision');
select is((select public.claim_ai_job_v2(job)->>'outcome' from original_match),'claimed',
  'the original generation still owns the claim');
select is((select reservation_outcome from public.reserve_ai_match_analysis(
  99004203,'acf64161-18b4-47db-8086-311334440002','th','v2',1,now()+interval '1 second','{"id":99004203}')),
  'source_busy','a new prompt cannot replace a running match');
select ok((select requested_by='acf64161-18b4-47db-8086-311334440001' and input_snapshot='{"id":99004203}'::jsonb
  and worker_attempt=1 and status='running' from public.ai_match_analyses where id=(select analysis_id from booked_match)),
  'the original payer, snapshot and worker attempt are preserved');
select is((select count(*)::integer from public.ai_daily_usage where user_id='acf64161-18b4-47db-8086-311334440002'),
  0,'the other fan was never charged');
select is((select public.finish_ai_job_v2(job,1,'busy-match',1,null,'OPENAI_QUOTA_EXHAUSTED',true)
  from original_match),'failed','the real provider refusal is recorded against the original generation');
select is((select request_count from public.ai_daily_usage where user_id='acf64161-18b4-47db-8086-311334440001'),
  0,'the original match payer gets the credit back');
select is((select reservation_outcome from public.reserve_ai_match_analysis(
  99004203,'acf64161-18b4-47db-8086-311334440002','th','v2',1,now()+interval '1 second','{"id":99004203,"revision":2}')),
  'queued','the changed source can be submitted after terminal failure');

-- Comparisons are private and keyed by owner. Changing the evidence is not a
-- reason to spend a second slot while the first generation is still active.
create temp table booked_pair as select * from public.reserve_ai_comparison(
  'acf64161-18b4-47db-8086-311334440001','team',101,202,'th','v1',1,
  '{"team":{"id":101}}','{"team":{"id":202}}');
create temp table original_pair as select payload as job from app_private.outbox_events
  where payload->>'comparisonId'=(select comparison_id::text from booked_pair);
create temp table changed_pair as select * from public.reserve_ai_comparison(
  'acf64161-18b4-47db-8086-311334440001','team',101,202,'th','v1',1,
  '{"team":{"id":101},"fixtures":[1]}','{"team":{"id":202}}');
select ok((select reservation_outcome='source_busy' and comparison_id is null and source_fingerprint is null
  and comparison_status is null and not should_enqueue from changed_pair),
  'changed evidence is busy even at the daily limit and exposes no older result');
select is((select public.claim_ai_job_v2(job)->>'outcome' from original_pair),'claimed','the first pair can still start');
select is((select reservation_outcome from public.reserve_ai_comparison(
  'acf64161-18b4-47db-8086-311334440001','team',101,202,'th','v1',5,
  '{"team":{"id":101},"fixtures":[1]}','{"team":{"id":202}}')),
  'source_busy','changed evidence cannot replace a running comparison even with spare quota');
select is((select count(*)::integer from app_private.outbox_events
  where payload->>'comparisonId'=(select comparison_id::text from booked_pair)),1,'no second generation was enqueued');
select is((select public.finish_ai_job_v2(job,1,'busy-pair',1,null,'OPENAI_QUOTA_EXHAUSTED',true)
  from original_pair),'failed','the original comparison can commit a refusal');
select is((select request_count from public.ai_daily_usage where user_id='acf64161-18b4-47db-8086-311334440001'),
  0,'the original comparison payment is refunded once');
select is((select reservation_outcome from public.reserve_ai_comparison(
  'acf64161-18b4-47db-8086-311334440001','team',101,202,'th','v1',1,
  '{"team":{"id":101},"fixtures":[1]}','{"team":{"id":202}}')),
  'queued','the new evidence can now start');
select is((select reservation_outcome from public.reserve_ai_comparison(
  'acf64161-18b4-47db-8086-311334440002','team',101,202,'th','v1',2,
  '{"team":{"id":101}}','{"team":{"id":202}}')),
  'queued','another user can independently analyze the same pair');

-- A different revision must also recover a stranded, paid job. Otherwise a
-- frequently updated fixture could stay busy until the row expires.
insert into public.ai_match_analyses(
  fixture_id,language,status,analysis_key,source_updated_at,input_snapshot,requested_by,prompt_version,updated_at
) values (99004203,'en','queued','latest',now(),'{"id":99004203}',
  'acf64161-18b4-47db-8086-311334440001','v1',now()-interval '2 days');
select is((select reservation_outcome from public.reserve_ai_match_analysis(
  99004203,'acf64161-18b4-47db-8086-311334440002','en','v1',3,now()+interval '1 second','{"id":99004203}')),
  'source_busy','the expired handoff is recovered without replacing the job');
select is((select public.claim_ai_job_v2(e.payload)->>'outcome' from app_private.outbox_events e
  join public.ai_match_analyses a on e.payload->>'generationId'=a.generation_id::text
  where a.fixture_id=99004203 and a.language='en' and a.source_updated_at=now() and e.published_at is null),
  'claimed','the recovered handoff still targets the older input');
select ok(not has_function_privilege('anon','public.reserve_ai_match_analysis(bigint,uuid,text,text,integer,timestamptz,jsonb)','execute')
  and not has_function_privilege('authenticated','public.reserve_ai_comparison(uuid,text,bigint,bigint,text,text,integer,jsonb,jsonb)','execute'),
  'public clients cannot bypass the authenticated reservation API');
select * from finish();
rollback;
