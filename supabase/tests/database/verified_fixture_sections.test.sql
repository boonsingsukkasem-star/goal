begin;
-- Isolated hosted test project only.
do $test$
declare
  payload jsonb := '{
    "fixture":{"id":2070000096,"date":"2026-12-30T12:00:00Z","status":{"short":"FT","long":"Finished","elapsed":90}},
    "league":{"id":2070000096,"season":2026,"name":"Test league"},
    "teams":{"home":{"id":2070000096,"name":"Home"},"away":{"id":2070000095,"name":"Away"}},
    "goals":{"home":0,"away":0},
    "statistics":[{"team":{"id":2070000096},"statistics":[{"type":"Shots","value":null},{"type":"Possession","value":" "}]}],
    "lineups":[{"team":{"id":2070000096},"formation":"4-4-2","startXI":[],"substitutes":[]}],
    "players":[{"team":{"id":2070000096},"players":[]}]
  }';
  f bigint;
  stamp timestamptz := clock_timestamp();
  sections jsonb;
begin
  f := public.ingest_api_football_fixture(payload,stamp);
  select data_status into sections from public.football_fixtures where id=f;
  if sections#>>'{statistics,state}' is distinct from 'empty'
     or sections#>>'{lineups,state}' is distinct from 'empty'
     or sections#>>'{players,state}' is distinct from 'empty'
     or (sections#>>'{statistics,checkedAt}')::timestamptz is distinct from stamp then
    raise exception 'Empty team wrappers must retain check time without claiming availability';
  end if;
  payload := jsonb_set(payload - 'lineups' - 'players','{statistics,0,statistics,0,value}','0');
  perform public.ingest_api_football_fixture(payload,stamp + interval '1 minute');
  select data_status into sections from public.football_fixtures where id=f;
  if sections#>>'{statistics,state}' is distinct from 'available'
     or (sections#>>'{lineups,checkedAt}')::timestamptz is distinct from stamp then
    raise exception 'A numeric zero is a statistic and untouched sections must not change';
  end if;
  if app_private.verified_fixture_sections(f,'NS','{}', '{"lineups":{"state":"available"}}')#>>'{lineups,state}' is distinct from 'pending'
     or app_private.verified_fixture_sections(f,'FT','{"fixtures":{"lineups":false}}', '{"lineups":{"state":"available"}}')#>>'{lineups,state}' is distinct from 'unsupported' then
    raise exception 'Missing sections must respect match state and coverage';
  end if;
end
$test$;
rollback;
