begin;
do $test$
declare first_id bigint; second_id bigint; team_id bigint;
begin
  first_id := public.ingest_api_football_league('{"league":{"id":999998101,"name":"Premier League"},"country":{"name":"England"},"seasons":[]}'::jsonb);
  perform public.store_football_catalog_page('country-test-league', 'league', 1, false,
    '[{"league":{"id":999998102,"name":"Premier League"},"country":{"name":"Ghana"}}]');
  second_id := public.upsert_api_football_entity('league','{"id":999998102,"name":"Premier League"}');
  if first_id = second_id or (select country_name from public.football_leagues where id=first_id) is distinct from 'England'
    or (select country_name from public.football_leagues where id=second_id) is distinct from 'Ghana'
    then raise exception 'Same-name leagues or partial updates lost their countries'; end if;
  perform public.upsert_api_football_entity('league','{"id":999998101,"name":"Premier League","country":"  Scotland  "}');
  if (select country_name from public.football_leagues where id=first_id) is distinct from 'Scotland'
    then raise exception 'Fixture league country not updated'; end if;
  perform public.store_football_catalog_page('country-test-team','team',1,false,
    '[{"team":{"id":999998103,"name":"United","country":"Ghana"}}]');
  team_id := public.upsert_api_football_entity('team','{"id":999998103,"name":"United","country":"  "}');
  if (select country_name from public.football_teams where id=team_id) is distinct from 'Ghana'
    then raise exception 'Team country lost on blank refresh'; end if;
  if has_function_privilege('authenticated','public.upsert_api_football_entity(text,jsonb)','execute')
    or has_function_privilege('anon','public.store_football_catalog_page(text,text,integer,boolean,jsonb)','execute')
    then raise exception 'Catalog must remain server-only'; end if;
end $test$;
select 'Country ingestion assertions passed' as result;
rollback;
