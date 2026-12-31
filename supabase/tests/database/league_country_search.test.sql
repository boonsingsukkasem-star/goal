begin;
do $test$
declare a bigint; b bigint; actual bigint[];
begin
  a := public.upsert_api_football_entity('league','{"id":999998105,"name":"Goal Test League","country":"B"}');
  b := public.upsert_api_football_entity('league','{"id":999998106,"name":"Goal Test League","country":"A"}');
  perform public.upsert_api_football_entity('league','{"id":999998107,"name":"Another Goal Test League","country":"A"}');
  select array_agg(id) into actual from public.search_football_leagues('goal  test league',0,2);
  if actual is distinct from array[b,a] then raise exception 'Exact league ordering failed'; end if;
  if (select id from public.search_football_leagues('goal test league',1,1)) is distinct from a then
    raise exception 'Offset page mismatch'; end if;
  if (select id from public.search_football_leagues('B Goal Test League',0,1)) is distinct from a
    or (select id from public.search_football_leagues('Goal Test League A',0,1)) is distinct from b
    then raise exception 'Country modifier failed'; end if;
  if exists(select from public.search_football_leagues('goal%test_league',0,1)) then raise exception 'Wildcard match'; end if;
  if has_function_privilege('anon','public.search_football_leagues(text,integer,integer)','execute') or
    has_function_privilege('authenticated','public.search_football_leagues(text,integer,integer)','execute')
    then raise exception 'Search RPC should be server-only'; end if;
end $test$;
select 'League country search assertions passed' as result;
rollback;
