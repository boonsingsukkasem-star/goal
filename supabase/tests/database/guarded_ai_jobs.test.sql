begin;

select plan(40);

select ok(not has_function_privilege('authenticated', 'public.claim_ai_job_v2(jsonb)', 'execute'),
  'clients cannot claim snapshots');
select ok(not has_function_privilege('anon', 'public.finish_ai_job_v2(jsonb,integer,text,integer,jsonb,text,boolean)', 'execute'),
  'clients cannot write outcomes');
select ok(has_function_privilege('service_role','public.finish_ai_job_v2(jsonb,integer,text,integer,jsonb,text,boolean)','execute')
  and has_function_privilege('service_role','public.claim_ai_job_v2(jsonb)','execute'),
  'the worker can claim and finish jobs');

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at
) values (
  'acda7ac1-a9db-4a1b-a222-311334440000',
  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  'guarded-ai@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
);
insert into public.football_leagues(id,name) values (99004101,'Guarded AI');
insert into public.football_seasons(id,league_id,name) values (99004102,99004101,'2026');
insert into public.football_fixtures(id,league_id,season_id,state_id,name,starts_at,provider_last_processed_at)
values (99004103,99004101,99004102,5,'Home vs Away',now(),'2026-12-31T10:01:02.123456Z');

set local role service_role;

create temp table match_reservation as
select * from public.reserve_ai_match_analysis(
  99004103,'acda7ac1-a9db-4a1b-a222-311334440000','th','guard-v1',20,
  '2026-12-31T10:01:02.123456Z','{"id":99004103}');
create temp table comparison_reservation as
select * from public.reserve_ai_comparison(
  'acda7ac1-a9db-4a1b-a222-311334440000','team',101,202,'en','guard-v1',20,
  '{"team":{"id":101},"fixtures":[]}','{"team":{"id":202},"fixtures":[]}');
create temp table milestone_reservation as
select * from public.reserve_system_ai_match_analysis(
  99004103,'th','guard-v1','fulltime',1000000,array[99004101]::bigint[],
  '2026-12-31T10:01:02.123456Z','{"id":99004103}');
create temp table jobs as
select payload as job,
  case when payload->>'analysisId'=(select analysis_id::text from match_reservation) then 'match'
       when payload->>'analysisId'=(select analysis_id::text from milestone_reservation) then 'auto'
       else 'compare' end as kind
from app_private.outbox_events
where topic='ai-analysis' and (
  payload->>'analysisId'=(select analysis_id::text from match_reservation) or
  payload->>'analysisId'=(select analysis_id::text from milestone_reservation) or
  payload->>'comparisonId'=(select comparison_id::text from comparison_reservation)
);
select is((select count(*)::integer from jobs),3,'each new reservation stages exactly one job');
select is((select reservation_outcome from public.reserve_ai_match_analysis(
  99004103,'acda7ac1-a9db-4a1b-a222-311334440000','th','guard-v1',20,
  '2026-12-31T10:01:02.123456Z','{"id":99004103}')),'reused','match reservation is idempotent');
select is((select reservation_outcome from public.reserve_ai_comparison(
  'acda7ac1-a9db-4a1b-a222-311334440000','team',101,202,'en','guard-v1',20,
  '{"team":{"id":101},"fixtures":[]}','{"team":{"id":202},"fixtures":[]}')),'reused','comparison reservation is idempotent');
select is((select request_count from public.ai_daily_usage where user_id='acda7ac1-a9db-4a1b-a222-311334440000'),
  2,'one charge per manual reservation');
select is((select job->>'sourceUpdatedAt' from jobs where kind='match'),
  '2026-12-31T10:01:02.123Z','the queue carries milliseconds for a microsecond database revision');
select is((select public.claim_ai_job_v2(job||'{"fixtureId":99004104}'::jsonb)->>'outcome' from jobs where kind='match'),
  'superseded','a mismatched fixture cannot claim the row');
select is((select public.claim_ai_job_v2(job)->>'attempt' from jobs where kind='match'),
  '1','first match claim uses the locked generation at queue timestamp precision');
select is((select public.claim_ai_job_v2(job)->>'outcome' from jobs where kind='match'),
  'in_progress','a live lease is distinguishable from completed work');
select is((select public.finish_ai_job_v2(job,1,'guard-match',1,null,'OPENAI_RATE_LIMITED',false)
  from jobs where kind='match'),'queued','transient failure releases the lease');
select is((select public.finish_ai_job_v2(job,1,'guard-match',1,null,'OPENAI_RATE_LIMITED',false)
  from jobs where kind='match'),'queued','lost transient failure acknowledgement is replayable');
select is((select public.claim_ai_job_v2(job)->>'attempt' from jobs where kind='match'),
  '2','redelivery receives a new attempt token');
select is((select public.finish_ai_job_v2(job,1,'guard-match',1,
  '{"content":{"summary":"obsolete"},"model":"test","responseId":"old"}',null,false)
  from jobs where kind='match'),'stale_attempt','an obsolete completion cannot cause a notification');
select is((select public.finish_ai_job_v2(job,2,'guard-match',9,
  '{"content":{"summary":"saved"},"model":"test","responseId":"saved","inputTokens":13,"outputTokens":7}',null,false)
  from jobs where kind='match'),'completed','the current worker can commit');
select is((select public.finish_ai_job_v2(job,2,'guard-match',9,null,'GENERATION_FAILED',true)
  from jobs where kind='match'),'already_finished','loss of an acknowledgement cannot overwrite success');
select is((select public.claim_ai_job_v2(job)->>'outcome' from jobs where kind='match'),
  'already_finished','a successful job is not reclaimed');
select ok((select status='completed' and result->>'summary'='saved' and generated_at is not null
  and provider_response_id='saved' and input_tokens=13 and output_tokens=7
  from public.ai_match_analyses where id=(select analysis_id from match_reservation)),
  'saved match result and usage are unchanged');
select is((select public.claim_ai_job_v2(job||'{"leftId":202}'::jsonb)->>'outcome' from jobs where kind='compare'),
  'superseded','a mismatched comparison cannot claim snapshots');
select is((select public.claim_ai_job_v2(job)#>>'{right_snapshot,team,id}' from jobs where kind='compare'),
  '202','the comparison is claimed with its reserved snapshot');
select throws_ok($$select public.finish_ai_job_v2(job,1,'guard-compare',1,null,'private details',true)
  from jobs where kind='compare'$$,'P0001','Invalid AI job outcome','untrusted error text is rejected');
select is((select public.finish_ai_job_v2(job,1,'guard-compare',1,null,'GENERATION_FAILED',true)
  from jobs where kind='compare'),'failed','terminal comparison failure is durable');
select is((select public.finish_ai_job_v2(job,1,'guard-compare-duplicate',2,null,'GENERATION_FAILED',true)
  from jobs where kind='compare'),'already_finished','a terminal replay cannot report a second failure');
select is((select public.claim_ai_job_v2(job)->>'outcome' from jobs where kind='compare'),
  'already_finished','a failed comparison is not reclaimed');
select is((select count(*)::integer from jobs cross join lateral public.claim_ai_comparison(
  (job->>'comparisonId')::uuid,(job->>'generationId')::uuid,job->>'sourceFingerprint') where kind='compare'),
  0,'the original comparison RPC also rejects failed jobs');
select is((select count(*)::integer from app_private.dead_letter_events
  where consumer_name='ai-analysis-v1' and message_id in ('guard-compare','guard-compare-duplicate','guard-match')),
  1,'only the committed terminal failure created evidence');
select is((select reservation_outcome from public.reserve_ai_comparison(
  'acda7ac1-a9db-4a1b-a222-311334440000','team',101,202,'en','guard-v1',20,
  '{"team":{"id":101},"fixtures":[]}','{"team":{"id":202},"fixtures":[]}')),'queued','an explicit retry can start a new comparison');
select is((select public.claim_ai_job_v2(job)->>'outcome' from jobs where kind='compare'),
  'superseded','the previous generation is no longer eligible');
select is((select public.finish_ai_job_v2(job,1,'guard-compare',9,null,'GENERATION_FAILED',true)
  from jobs where kind='compare'),'stale_attempt','old comparison reports cannot overwrite the replacement');
create temp table comparison_retry as
select payload as job from app_private.outbox_events e join public.ai_comparisons c
  on c.generation_id::text=e.payload->>'generationId' where c.id=(select comparison_id from comparison_reservation);
select is((select public.claim_ai_job_v2(job)->>'attempt' from comparison_retry),
  '1','a fresh generation resets the attempt budget');
select is((select public.finish_ai_job_v2(job,1,'guard-retry',1,
  '{"content":{"headline":"saved"},"model":"test","responseId":"compare"}',null,false) from comparison_retry),
  'completed','new comparison completes independently');
select is((select public.claim_ai_job_v2(job)->>'outcome' from jobs where kind='auto'),
  'claimed','automatic job can be claimed');
select is((select public.finish_ai_job_v2(job,1,'guard-auto',1,null,'OPENAI_QUOTA_EXHAUSTED',true)
  from jobs where kind='auto'),'failed','hard provider refusal ends the milestone');
select is((select count(*)::integer from jobs cross join lateral public.claim_ai_match_analysis(
  (job->>'analysisId')::uuid,(job->>'generationId')::uuid,(job->>'sourceUpdatedAt')::timestamptz) where kind='auto'),
  0,'the original match RPC also rejects failed jobs');
create temp table duplicate_milestone as
select * from public.reserve_system_ai_match_analysis(
  99004103,'th','guard-v1','fulltime',1000000,array[99004101]::bigint[],
  '2026-12-31T10:01:02.123456Z','{"id":99004103}');
select is((select analysis_status from duplicate_milestone),'failed','automatic retries cannot reset terminal state');
select is((select budget_remaining from duplicate_milestone),(select budget_remaining from milestone_reservation),
  'an already failed automatic milestone is not billed twice');

-- Simulate the original event having already been removed by retention.
insert into public.ai_match_analyses (
  fixture_id,language,status,analysis_key,source_updated_at,input_snapshot,requested_by,prompt_version,updated_at
) values (99004103,'en','running','latest','2026-12-31T10:01:02.123456Z','{"id":99004103}',
  'acda7ac1-a9db-4a1b-a222-311334440000','guard-v1',now()-interval '2 days');
select is((select reservation_outcome from public.reserve_ai_match_analysis(
  99004103,'acda7ac1-a9db-4a1b-a222-311334440000','en','guard-v1',20,
  '2026-12-31T10:01:02.123456Z','{"id":99004103}')),'reused','expired handoff reuses the original match reservation');
select is((select public.claim_ai_job_v2(payload)->>'outcome' from app_private.outbox_events e
  join public.ai_match_analyses a on a.generation_id::text=e.payload->>'generationId'
  where a.fixture_id=99004103 and a.language='en' and e.published_at is null),
  'claimed','the missing handoff is rebuilt and an expired lease can be reclaimed');
select is((select request_count from public.ai_daily_usage where user_id='acda7ac1-a9db-4a1b-a222-311334440000'),
  3,'recovery costs no additional quota');
select * from finish();
rollback;
