-- A team wrapper can be present with no usable nested values. Check the rows
-- that survived ingestion so skipped teams and players cannot imply coverage.
set local lock_timeout = '5s';

create function app_private.verified_fixture_sections(
  p_fixture_id bigint, p_code text, p_coverage jsonb, p_status jsonb
) returns jsonb language plpgsql stable security invoker set search_path = '' as $fn$
declare
  section text;
  coverage_key text;
  has_rows boolean;
  missing_state text;
begin
  foreach section in array array['statistics','lineups','players'] loop
    continue when p_status#>>array[section,'state'] is distinct from 'available';
    case section
      when 'statistics' then
        coverage_key := 'statistics_fixtures';
        has_rows := exists (
          select 1 from public.football_fixture_statistics s
          where s.fixture_id=p_fixture_id and jsonb_typeof(s.value) in ('number','string')
            and s.value#>>'{}' ~ '[^[:space:]]'
        );
      when 'lineups' then
        coverage_key := 'lineups';
        has_rows := exists (
          select 1 from public.football_fixture_lineups l where l.fixture_id=p_fixture_id
        );
      when 'players' then
        coverage_key := 'statistics_players';
        has_rows := exists (
          select 1 from public.football_fixture_player_statistics ps
          where ps.fixture_id=p_fixture_id and jsonb_typeof(ps.statistics)='array' and ps.statistics <> '[]'
        );
    end case;
    if not has_rows then
      missing_state := case
        when p_code in ('NS','TBD') then 'pending'
        when p_coverage#>>array['fixtures',coverage_key]='false' then 'unsupported'
        else 'empty' end;
      p_status := jsonb_set(p_status,array[section,'state'],to_jsonb(missing_state));
    end if;
  end loop;
  return p_status;
end
$fn$;
revoke all on function app_private.verified_fixture_sections(bigint,text,jsonb,jsonb)
  from public,anon,authenticated,service_role;

-- Keep the existing fixture lock, stale-write guard and score reconciliation.
-- Only verify sections present in this update, never a calendar-only refresh.
do $migration$
declare
  definition text := pg_get_functiondef('public.ingest_api_football_fixture(jsonb,timestamptz)'::regprocedure);
  anchor text := E'\n return v_id;\n';
begin
  if array_length(string_to_array(definition,anchor),1) <> 2 then
    raise exception 'Unexpected fixture ingest return path';
  end if;
  execute replace(definition,anchor,$hook$
 if v_status ?| array['statistics','lineups','players'] then
   declare verified jsonb;
   begin
     verified := app_private.verified_fixture_sections(v_id,v_code,v_coverage,v_status);
     if verified is distinct from v_status then
       update public.football_fixtures set data_status=data_status||verified where id=v_id;
     end if;
   end;
 end if;
 return v_id;
$hook$);
end
$migration$;

with corrected as materialized (
  select f.id, f.data_status as original,
    app_private.verified_fixture_sections(f.id,f.state_code,s.coverage,f.data_status) as verified
  from public.football_fixtures f join public.football_seasons s on s.id=f.season_id
  where f.api_football_id is not null and f.data_status ?| array['statistics','lineups','players']
)
update public.football_fixtures f set data_status=c.verified
from corrected c where f.id=c.id and f.data_status=c.original and c.original is distinct from c.verified;
