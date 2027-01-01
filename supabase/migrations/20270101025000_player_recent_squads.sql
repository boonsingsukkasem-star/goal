begin;
-- The latest confirmed match sheet is historical evidence only. A player
-- may be an unused substitute, play internationally or have since moved.
create function public.football_player_recent_squads(p_player_ids bigint[])
returns table(player_id bigint, team_name text)
language sql stable security invoker set search_path = '' as $$
  select requested.id, t.name::text
  from (select distinct id from unnest(p_player_ids[1:50]) ids(id)) requested
  cross join lateral (
    select f.id, min(sheet.team_id) as team_id
    from (
      select fixture_id, team_id from public.football_fixture_lineups where player_id = requested.id
      union all
      select fixture_id, team_id from public.football_fixture_player_statistics where player_id = requested.id
    ) sheet
    join public.football_fixtures f on f.id = sheet.fixture_id
    join public.football_fixture_participants p on p.fixture_id = f.id and p.team_id = sheet.team_id
    where f.api_football_id is not null and f.state_code in ('FT','AET','PEN')
      and f.starts_at <= now()
    group by f.id, f.starts_at
    having count(distinct sheet.team_id) = 1
    order by f.starts_at desc, f.id desc
    limit 1
  ) recent
  join public.football_teams t on t.id = recent.team_id;
$$;
revoke all on function public.football_player_recent_squads(bigint[]) from public, anon, authenticated;
grant execute on function public.football_player_recent_squads(bigint[]) to service_role;
commit;
