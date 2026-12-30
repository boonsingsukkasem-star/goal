begin;

-- Live updates may contain events without the rest of the fixture detail.
do $test$
declare
 p jsonb := '{"fixture":{"id":2070000091,"date":"2026-12-30T12:00:00Z","status":{"short":"1H","long":"First Half","elapsed":9}},"league":{"id":2070000001,"season":2026,"name":"Temporary test league"},"teams":{"home":{"id":2070000002,"name":"Test A"},"away":{"id":2070000003,"name":"Test B"}},"goals":{"home":0,"away":0},"events":[]}'::jsonb;
 f bigint; old_home bigint; swapped bigint; stamp timestamptz := clock_timestamp();
begin
 if exists(select 1 from public.football_fixtures where api_football_id=2070000091) then raise exception 'Test id in use'; end if;
 f:=public.ingest_api_football_fixture(p,stamp);
 if (select detail_checked_at from public.football_fixtures where id=f) is not null then raise exception 'Events marked detail'; end if;
 select team_id into strict old_home from public.football_fixture_participants where fixture_id=f and location='home';
 p:=jsonb_set(p,'{teams}',jsonb_build_object('away',p#>'{teams,home}','home',p#>'{teams,away}'));
 perform public.ingest_api_football_fixture(p||'{"statistics":[]}'::jsonb,stamp+interval '1 second');
 select team_id into strict swapped from public.football_fixture_participants where fixture_id=f and location='away';
 if old_home is distinct from swapped then raise exception 'Swap failed'; end if;
 perform public.ingest_api_football_fixture(p,stamp+interval '2 seconds');
 if (select detail_checked_at from public.football_fixtures where id=f) is distinct from (stamp+interval '1 second') then raise exception 'Detail refresh timestamp wrong'; end if;
end $test$;

select 'participant corrections and detail freshness passed' as result;
rollback;
