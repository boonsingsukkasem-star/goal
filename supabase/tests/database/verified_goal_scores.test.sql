begin;
-- Run on the isolated hosted test project with the repository migrations applied.
do $test$
declare
  payload jsonb := '{
    "fixture":{"id":2070000097,"date":"2026-12-30T12:00:00Z","status":{"short":"2H","long":"Second Half","elapsed":75}},
    "league":{"id":2070000097,"season":2026,"name":"Test league"},
    "teams":{"home":{"id":2070000097,"name":"Home"},"away":{"id":2070000098,"name":"Away"}},
    "goals":{"home":1,"away":2},
    "events":[
      {"time":{"elapsed":10},"team":{"id":2070000098},"type":"Goal","detail":"Own Goal"},
      {"time":{"elapsed":14},"team":{"id":2070000097},"type":"Goal","detail":"Missed Penalty"},
      {"time":{"elapsed":45,"extra":2},"team":{"id":2070000097},"type":"Goal","detail":"Penalty"},
      {"time":{"elapsed":64},"team":{"id":2070000098},"type":"Goal","detail":"Normal Goal"}
    ]
  }';
  f bigint;
  stamp timestamptz := clock_timestamp();
  results text[];
begin
  if exists(select 1 from public.football_fixtures where api_football_id=2070000097)
    then raise exception 'Test id in use'; end if;
  f := public.ingest_api_football_fixture(payload,stamp);
  select array_agg(result order by sort_order) into results from public.football_fixture_events where fixture_id=f;
  if results is distinct from array['0-1',null,'1-1','1-2'] then raise exception 'Incorrect running scores %',results; end if;
  -- A calendar update can change the totals without replacing the events.
  perform public.ingest_api_football_fixture((payload-'events')||'{"goals":{"home":1,"away":3}}',stamp+interval '1 second');
  if exists(select 1 from public.football_fixture_events where fixture_id=f and result is not null)
    then raise exception 'Stale scores retained'; end if;
  perform public.ingest_api_football_fixture(payload,stamp);
  if exists(select 1 from public.football_fixture_events where fixture_id=f and result is not null)
    then raise exception 'Older payload revived stale scores'; end if;
  payload := jsonb_set(payload,'{fixture,status,short}','"PEN"');
  payload := jsonb_set(payload,'{events}',payload->'events'||'[
    {"time":{"elapsed":80},"team":{"id":2070000097},"type":"Goal","detail":"Normal Goal"},
    {"time":{"elapsed":121},"team":{"id":2070000098},"type":"Goal","detail":"Penalty","comments":"Penalty Shootout"}
  ]'::jsonb);
  payload := jsonb_set(payload,'{goals,home}','2');
  perform public.ingest_api_football_fixture(payload,stamp+interval '2 seconds');
  perform public.ingest_api_football_fixture(payload,stamp+interval '3 seconds');
  select array_agg(result order by sort_order) into results from public.football_fixture_events where fixture_id=f;
  if results is distinct from array['0-1',null,'1-1','1-2','2-2',null] then raise exception 'Shootout or retry %',results; end if;
  if has_function_privilege('anon','app_private.refresh_goal_scores(bigint)','execute')
    or has_function_privilege('authenticated','app_private.refresh_goal_scores(bigint)','execute')
    then raise exception 'Client may not rewrite scores'; end if;
end;
$test$;
rollback;
