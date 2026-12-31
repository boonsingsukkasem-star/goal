-- Keep the existing RPC available to older deployments. The inner function
-- authenticates the viewer and ranks the feed, while RLS scopes the extra IDs.
set local lock_timeout = '5s';

create function public.get_my_fixture_feed(p_limit integer default 20)
returns table (fixture_id bigint, reasons text[], favorite_player_ids bigint[])
language sql security invoker set search_path = '' as $$
  select item.fixture_id, item.reasons,
    case when 'favorite_player' = any(item.reasons) then array(
      select distinct lineup.player_id
      from public.football_fixture_lineups as lineup
      join public.user_favorites as favorite
        on favorite.entity_type = 'player' and favorite.entity_id = lineup.player_id
      where lineup.fixture_id = item.fixture_id and favorite.user_id = (select auth.uid())
      order by lineup.player_id
    ) else '{}'::bigint[] end
  from public.get_my_personalized_fixture_ids(p_limit) with ordinality as item
  order by item.ordinality;
$$;

revoke all on function public.get_my_fixture_feed(integer) from public, anon;
grant execute on function public.get_my_fixture_feed(integer) to authenticated;
