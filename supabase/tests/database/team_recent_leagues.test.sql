begin;
do $test$
declare
  team_ids bigint[];
  expected record;
  actual record;
begin
  if has_function_privilege('anon','public.football_team_recent_leagues(bigint[])','execute')
    or has_function_privilege('authenticated','public.football_team_recent_leagues(bigint[])','execute')
    or not has_function_privilege('service_role','public.football_team_recent_leagues(bigint[])','execute')
    then raise exception 'Wrong league lookup permissions'; end if;
  if exists(select from public.football_team_recent_leagues('{}')) then raise exception 'Unexpected context for empty page'; end if;

  select p.team_id,l.name,l.country_name into expected
  from public.football_fixtures f join public.football_fixture_participants p on p.fixture_id=f.id
  join public.football_leagues l on l.id=f.league_id
  where f.api_football_id is not null and f.starts_at<=now() and f.state_code in ('FT','AET','PEN') and l.type='League'
  order by f.starts_at desc, f.id desc limit 1;
  if found then
    team_ids:=array[expected.team_id,expected.team_id];
    select * into strict actual from public.football_team_recent_leagues(team_ids);
    if actual.league_name is distinct from expected.name or actual.country_name is distinct from expected.country_name
      then raise exception 'Incorrect recent league'; end if;
  end if;
end $test$;
select 'Recent league assertions passed' as result;
rollback;
