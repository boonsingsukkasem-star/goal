begin;

-- One indexed lookup per team, bounded by the maximum catalog page size.
-- The competition is historical context. It cannot establish team nationality.
create function public.football_team_recent_leagues(p_team_ids bigint[])
returns table(team_id bigint, league_name text, country_name text)
language sql stable security invoker set search_path = '' as $$
  select requested.id, recent.name::text, recent.country_name
  from (select distinct id from unnest(p_team_ids[1:50]) as ids(id)) requested
  cross join lateral (
    select l.name, l.country_name
    from public.football_fixture_participants p
    join public.football_fixtures f on f.id = p.fixture_id
    join public.football_leagues l on l.id = f.league_id
    where p.team_id = requested.id and f.api_football_id is not null
      and l.type = 'League' and f.state_code in ('FT', 'AET', 'PEN')
      and f.starts_at <= now()
    order by f.starts_at desc, f.id desc
    limit 1
  ) recent;
$$;
revoke all on function public.football_team_recent_leagues(bigint[]) from public, anon, authenticated;
grant execute on function public.football_team_recent_leagues(bigint[]) to service_role;

commit;
