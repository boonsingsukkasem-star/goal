-- Rank fresh matches before applying the feed limit. Follow the same freshness
-- and kickoff windows as FootballReadService, even when a scan was missed.
set local lock_timeout = '5s';

create or replace function public.get_personalized_fixture_ids(p_user_id uuid, p_limit integer default 20)
returns table (fixture_id bigint, reasons text[])
language sql
security definer
set search_path = ''
as $$
  with candidates as (
    select follow.fixture_id, 'followed_match'::text as reason
    from public.match_follows follow where follow.user_id = p_user_id
    union all
    select participant.fixture_id, 'favorite_team'
    from public.user_favorites favorite
    join public.football_fixture_participants participant
      on favorite.entity_type = 'team' and participant.team_id = favorite.entity_id
    where favorite.user_id = p_user_id
    union all
    select fixture.id, 'favorite_league'
    from public.user_favorites favorite
    join public.football_fixtures fixture
      on favorite.entity_type = 'league' and fixture.league_id = favorite.entity_id
    where favorite.user_id = p_user_id
    union all
    select lineup.fixture_id, 'favorite_player'
    from public.user_favorites favorite
    join public.football_fixture_lineups lineup
      on favorite.entity_type = 'player' and lineup.player_id = favorite.entity_id
    where favorite.user_id = p_user_id
  ), ranked as (
    select fixture.id as fixture_id,
      array_agg(distinct candidate.reason order by candidate.reason) as reasons,
      fixture.starts_at,
      coalesce(fixture.is_live
        and fixture.starts_at between now() - interval '6 hours' and now()
        and fixture.provider_last_processed_at >= now() - interval '10 minutes', false) as live_now
    from candidates candidate
    join public.football_fixtures fixture on fixture.id = candidate.fixture_id
    where fixture.starts_at >= now() - interval '24 hours'
      and fixture.starts_at <= now() + interval '30 days'
    group by fixture.id
  )
  select ranked.fixture_id, ranked.reasons
  from ranked
  order by ranked.live_now desc,
    abs(extract(epoch from ranked.starts_at - now())),
    ranked.starts_at, ranked.fixture_id
  limit least(greatest(p_limit, 1), 50);
$$;

revoke all on function public.get_personalized_fixture_ids(uuid, integer) from public, anon, authenticated;
grant execute on function public.get_personalized_fixture_ids(uuid, integer) to service_role;
