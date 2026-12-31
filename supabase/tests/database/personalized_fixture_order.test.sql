begin;
-- Exercise the deployed ranking query with transaction-local fixtures only.
-- No accounts, follows or notifications are created in application tables.
create temporary table football_fixtures (
  id bigint primary key, league_id bigint, starts_at timestamptz,
  is_live boolean, provider_last_processed_at timestamptz
);
create temporary table match_follows (user_id uuid, fixture_id bigint);
create temporary table user_favorites (user_id uuid, entity_type text, entity_id bigint);
create temporary table football_fixture_participants (fixture_id bigint, team_id bigint);
create temporary table football_fixture_lineups (fixture_id bigint, player_id bigint);

do $test$
declare
  viewer uuid := gen_random_uuid();
  sql_body text;
  actual bigint[];
  reasons_for_live text[];
begin
  if has_function_privilege('anon','public.get_personalized_fixture_ids(uuid,integer)','execute')
    or has_function_privilege('authenticated','public.get_personalized_fixture_ids(uuid,integer)','execute')
    or not has_function_privilege('service_role','public.get_personalized_fixture_ids(uuid,integer)','execute')
  then raise exception 'Unexpected personalized feed grants'; end if;

  insert into pg_temp.football_fixtures values
    (1, 7, now()-interval '23 hours', true, now()),
    (2, 7, now()-interval '70 minutes', true, now()-interval '11 minutes'),
    (3, 7, now()-interval '45 minutes', true, now()-interval '10 minutes'),
    (4, 7, now()+interval '2 minutes', false, null),
    (5, 7, now()-interval '12 minutes', true, null),
    (6, 7, now()-interval '12 minutes', false, now()),
    (7, 7, now()+interval '31 days', false, null),
    (8, 7, now()-interval '25 hours', false, null),
    (9, 8, now()-interval '1 minute', true, now()),
    (10,7, now()+interval '5 minutes', true, now());
  insert into pg_temp.match_follows values (viewer, 3), (gen_random_uuid(),9);
  insert into pg_temp.user_favorites values (viewer,'league',7);
  select replace(prosrc, 'public.', 'pg_temp.') into strict sql_body from pg_proc
    where oid='public.get_personalized_fixture_ids(uuid,integer)'::regprocedure;
  execute format('create function pg_temp.ranked_feed(p_user_id uuid,p_limit integer)
    returns table(fixture_id bigint,reasons text[]) language sql set search_path = '''' as %L', sql_body);
  select array_agg(fixture_id order by ordinality) into actual
    from pg_temp.ranked_feed(viewer, 20) with ordinality;
  if actual is distinct from array[3,4,10,5,6,2,1]::bigint[] then
    raise exception 'Unexpected feed order %', actual;
  end if;
  select reasons into strict reasons_for_live from pg_temp.ranked_feed(viewer,1) where fixture_id=3;
  if reasons_for_live is distinct from array['favorite_league','followed_match'] then
    raise exception 'Missing feed reasons';
  end if;
end;
$test$;
rollback;
