begin;
set local lock_timeout = '5s';

-- Provider country labels include World and regional competitions. Legacy
-- numeric country IDs are unrelated, and a league is not a team's nationality.
alter table public.football_leagues add column country_name text;
alter table public.football_teams add column country_name text;

-- Fixture and team payloads carry country directly. Partial snapshots must
-- preserve the last known value. CREATE OR REPLACE retains server-only grants.
create or replace function public.upsert_api_football_entity(p_kind text,p_payload jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  v_id bigint;
  v_provider bigint := (p_payload->>'id')::bigint;
  v_country text := case when jsonb_typeof(p_payload->'country') = 'string'
    then nullif(btrim(p_payload->>'country'), '') end;
begin
  if v_provider is null or v_provider<=0 then raise exception 'Invalid upstream identity'; end if;
  if p_kind='league' then
    insert into public.football_leagues(api_football_id,name,image_url,type,country_name)
    values(v_provider,p_payload->>'name',p_payload->>'logo',p_payload->>'type',v_country)
    on conflict(api_football_id) do update set
      name=excluded.name, image_url=coalesce(excluded.image_url,football_leagues.image_url),
      type=coalesce(excluded.type,football_leagues.type),
      country_name=coalesce(excluded.country_name,football_leagues.country_name)
    returning id into v_id;
  elsif p_kind='team' then
    insert into public.football_teams(api_football_id,name,image_url,short_code,founded,country_name)
    values(v_provider,p_payload->>'name',p_payload->>'logo',p_payload->>'code',nullif((p_payload->>'founded')::integer,0),v_country)
    on conflict(api_football_id) do update set
      name=excluded.name, image_url=coalesce(excluded.image_url,football_teams.image_url),
      short_code=coalesce(excluded.short_code,football_teams.short_code),
      founded=coalesce(excluded.founded,football_teams.founded),
      country_name=coalesce(excluded.country_name,football_teams.country_name)
    returning id into v_id;
  elsif p_kind='player' then
    insert into public.football_players(api_football_id,display_name,image_url,date_of_birth)
    values(v_provider,p_payload->>'name',p_payload->>'photo',nullif(p_payload#>>'{birth,date}','')::date)
    on conflict(api_football_id) do update set display_name=excluded.display_name,image_url=coalesce(excluded.image_url,football_players.image_url),date_of_birth=coalesce(excluded.date_of_birth,football_players.date_of_birth)
    returning id into v_id;
  else raise exception 'Unsupported entity kind'; end if;
  return v_id;
end $$;

-- League catalog and search responses nest the name beside the league.
CREATE OR REPLACE FUNCTION public.ingest_api_football_league(payload jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint; item jsonb; begin
 v_id:=public.upsert_api_football_entity('league',(payload->'league') || jsonb_build_object('country',payload#>>'{country,name}'));
 update public.football_seasons set is_current=false where league_id=v_id;
 for item in select value from jsonb_array_elements(payload->'seasons') loop
  insert into public.football_seasons(league_id,year,name,is_current,starts_on,ends_on,coverage)
  values(v_id,(item->>'year')::integer,item->>'year',coalesce((item->>'current')::boolean,false),(item->>'start')::date,(item->>'end')::date,coalesce(item->'coverage','{}'))
  on conflict(league_id,year) where year is not null do update set is_current=excluded.is_current,starts_on=excluded.starts_on,ends_on=excluded.ends_on,coverage=excluded.coverage;
 end loop;
 return v_id;
end $function$
;

CREATE OR REPLACE FUNCTION public.store_football_catalog_page(p_key text, p_kind text, p_page integer, p_more boolean, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ids bigint[]; item jsonb; entity jsonb; identifier bigint; previous public.football_catalog_searches%rowtype; begin
 if p_page<1 or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>1000 then raise exception 'Invalid catalog page'; end if;
 perform pg_advisory_xact_lock(hashtextextended('catalog:'||p_key,0));
 select * into previous from public.football_catalog_searches where cache_key=p_key for update;
 if p_page>1 and (previous.cache_key is null or previous.next_page<>p_page or previous.kind<>p_kind) then raise exception 'Catalog page out of sequence'; end if;
 ids:=case when p_page=1 then '{}'::bigint[] else previous.entity_ids end;
 for item in select value from jsonb_array_elements(p_items) loop
  entity:=item->p_kind;
  if p_kind='league' then
    entity:=entity || jsonb_build_object('country',item#>>'{country,name}');
  end if;
  identifier:=public.upsert_api_football_entity(p_kind,entity);
  if not identifier=any(ids) then ids:=array_append(ids,identifier); end if;
 end loop;
 insert into public.football_catalog_searches(cache_key,kind,entity_ids,next_page,has_more)
 values(p_key,p_kind,ids,p_page+1,p_more) on conflict(cache_key) do update set
 entity_ids=excluded.entity_ids,next_page=excluded.next_page,has_more=excluded.has_more,updated_at=now();
 delete from public.football_catalog_searches where updated_at<now()-interval '1 day';
end $function$
;

commit;
