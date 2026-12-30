-- Player profiles read matches by player, while ingestion uses fixture-first keys.
-- Keep both sides of substitution and assist lookups indexable.
create index football_events_player_fixture_idx
  on public.football_fixture_events (player_id, fixture_id)
  where player_id is not null;
create index football_events_related_player_fixture_idx
  on public.football_fixture_events (related_player_id, fixture_id)
  where related_player_id is not null;
create index football_player_statistics_player_fixture_idx
  on public.football_fixture_player_statistics (player_id, fixture_id);
