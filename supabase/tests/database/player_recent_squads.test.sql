begin;
-- Exercise the installed query with synthetic match sheets in this session only.
create temporary table football_fixtures(id bigint, starts_at timestamptz, state_code text, api_football_id bigint);
create temporary table football_fixture_lineups(fixture_id bigint, team_id bigint, player_id bigint);
create temporary table football_fixture_player_statistics(like football_fixture_lineups);
create temporary table football_fixture_participants(fixture_id bigint, team_id bigint);
create temporary table football_teams(id bigint, name text);

do $test$
declare
  signature text := 'public.football_player_recent_squads(bigint[])';
  definition text;
  squads text[];
begin
  if has_function_privilege('anon',signature,'execute')
    or has_function_privilege('authenticated',signature,'execute')
    or not has_function_privilege('service_role',signature,'execute')
    then raise exception 'Squad lookup must stay service-only'; end if;
  definition := replace(pg_get_functiondef(signature::regprocedure),'public.','pg_temp.');
  if definition not like 'CREATE OR REPLACE FUNCTION pg_temp.%' then raise exception 'Unisolated RPC'; end if;
  execute definition;
  insert into pg_temp.football_teams values (1,'First'),(2,'Second'),(3,'Unrelated');
  insert into pg_temp.football_fixtures values
    (1,now()-interval '3 days','FT',10),(2,now()-interval '2 days','AET',20),
    (3,now()-interval '1 day','PEN',30),(4,now()-interval '2 hours','PST',40),
    (5,now()+interval '1 day','FT',50),(6,now()-interval '1 hour','FT',null);
  insert into pg_temp.football_fixture_participants select id,team from pg_temp.football_fixtures cross join generate_series(1,2) team;
  insert into pg_temp.football_fixture_lineups values
    (1,1,11),(2,2,11),(3,1,11),(4,1,11),(5,1,11),(6,1,11),(1,2,22),(3,3,33);
  insert into pg_temp.football_fixture_player_statistics values (2,2,11),(3,2,11),(3,1,22);
  select array_agg(team_name order by player_id) into squads
    from pg_temp.football_player_recent_squads(array[22,11,11,33,44]);
  if squads is distinct from array['Second','First']
    then raise exception 'Unexpected squad evidence %',squads; end if;
  if exists(select from pg_temp.football_player_recent_squads(array_fill(33,array[50]) || 11))
    then raise exception 'Unbounded lookup'; end if;
end;
$test$;
rollback;
