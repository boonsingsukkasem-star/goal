-- Keep all prior ingest hardening. Change only the two statements below,
-- failing the migration if the function has diverged.
do $migration$
declare
  definition text := pg_get_functiondef('public.ingest_api_football_fixture(jsonb,timestamptz)'::regprocedure);
  old_detail text := $sql$case when v_status<>'{}' then p_fetched_at end$sql$;
  participant_anchor text := 'returning id into v_id;';
begin
  if position(old_detail in definition) = 0 or
     array_length(string_to_array(definition, participant_anchor), 1) <> 2 then
    raise exception 'Unexpected ingest_api_football_fixture definition';
  end if;

  -- Live scans include events but do not confirm lineups or statistics.
  definition := replace(definition, old_detail,
    $sql$case when v_status ?| array['statistics','lineups','players'] then p_fetched_at end$sql$);

  -- A provider correction may swap both sides. Remove changed slots together
  -- while the existing fixture lock is held, before the per-location upserts.
  definition := replace(definition, participant_anchor, participant_anchor || $sql$
 if v_home = v_away then
   raise exception 'Fixture teams must be distinct' using errcode = '22023';
 end if;
 delete from public.football_fixture_participants
 where fixture_id = v_id
   and team_id is distinct from case location when 'home' then v_home else v_away end;
$sql$);
  execute definition;
end
$migration$;
