begin;

-- Validate the actual quota counters, including a worker finishing after midnight.
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99000000-0000-4000-a000-000000000091','00000000-0000-0000-0000-000000000000',
'authenticated','authenticated','ai-daily-refund@example.invalid','','{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.football_leagues (id,name) values (9900091,'AI refund test');
insert into public.football_seasons (id,league_id,name) values (9900091,9900091,'Refund 2026');
insert into public.football_fixtures(id,league_id,season_id,state_id,name,starts_at,provider_last_processed_at)
values (9900091,9900091,9900091,5,'Refund home vs Refund away',now(),now());

set local role service_role;
do $test$
declare
  fan uuid := '99000000-0000-4000-a000-000000000091';
  today date := (now() at time zone 'utc')::date;
  reservation record;
  initial_generation uuid;
  candidate uuid;
begin
  select * into strict reservation from public.reserve_ai_match_analysis(
    9900091,fan,'th','refund-test',1,now(),'{"id":9900091}');
  if reservation.quota_remaining <> 0 or not reservation.should_enqueue then
    raise exception 'Expected a single charged request';
  end if;
  candidate := reservation.analysis_id;
  update public.ai_match_analyses set status='running' where id=candidate
  returning generation_id into initial_generation;
  update public.ai_match_analyses set status='failed', error_code='OPENAI_QUOTA_EXHAUSTED' where id=candidate;
  if (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today) is distinct from 0
    then raise exception 'Hard provider refusal consumed personal quota'; end if;

  select * into strict reservation from public.reserve_ai_match_analysis(
    9900091,fan,'th','refund-test',1,now(),'{"id":9900091}');
  if not reservation.should_enqueue or reservation.quota_remaining <> 0
    or (select generation_id from public.ai_match_analyses where id=candidate)=initial_generation
    then raise exception 'Manual retry must reserve a fresh generation'; end if;
  update public.ai_match_analyses set status='running' where id=candidate;
  update public.ai_match_analyses set status='failed',error_code='OPENAI_KEY_INVALID' where id=candidate;
  if (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today) <> 0
    then raise exception 'A later generation was not credited'; end if;

  select * into strict reservation from public.reserve_ai_comparison(
    fan,'team',101,102,'en','compare-refund',1,'{"team":{"id":101}}','{"team":{"id":102}}');
  if not reservation.should_enqueue then raise exception 'Comparison was not reserved'; end if;
  -- A duplicate terminal write for the match cannot refund the comparison.
  update public.ai_match_analyses set status='failed',error_code='OPENAI_KEY_INVALID' where id=candidate;
  if (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today) <> 1
    then raise exception 'Duplicate failure returned quota twice'; end if;

  candidate := reservation.comparison_id;
  update public.ai_comparisons set status='running' where id=candidate;
  update public.ai_comparisons set status='failed',error_code='OPENAI_ACCESS_DENIED' where id=candidate;
  if (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today) <> 0
    then raise exception 'Comparison access refusal consumed user quota'; end if;
  perform public.reserve_ai_comparison(fan,'team',101,102,'en','compare-refund',1,
    '{"team":{"id":101}}','{"team":{"id":102}}');
  update public.ai_comparisons set status='running' where id=candidate;
  update public.ai_comparisons set status='failed',error_code='GENERATION_FAILED' where id=candidate;
  if (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today) <> 1
    then raise exception 'A generic failure bypassed quota accounting'; end if;
  -- Attribute the charge to yesterday while preserving an unrelated reservation today.
  insert into public.ai_daily_usage(user_id,usage_date,request_count) values(fan,today-1,1);
  perform public.reserve_ai_comparison(fan,'team',101,102,'en','compare-refund',2,
    '{"team":{"id":101}}','{"team":{"id":102}}');
  update public.ai_daily_usage set request_count=1 where user_id=fan and usage_date=today;
  update public.ai_comparisons set status='running',quota_reserved_on=today-1 where id=candidate;
  update public.ai_comparisons set status='failed',error_code='OPENAI_KEY_EXPIRED' where id=candidate;
  if (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today-1) <> 0
    or (select request_count from public.ai_daily_usage where user_id=fan and usage_date=today) <> 1
    then raise exception 'Refusal credited the wrong UTC day'; end if;
  if has_column_privilege('authenticated','public.ai_comparisons','quota_reserved_on','update')
    or has_function_privilege('authenticated','app_private.ai_quota_reservation()','execute')
    then raise exception 'A user can manipulate refund tracking'; end if;
end;
$test$;
reset role;
rollback;
