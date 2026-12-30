begin;

-- Linked Cloud already has news and fixtures. Everything here, including the reader, rolls back.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
    raw_user_meta_data, created_at, updated_at)
values ('ac7b44d0-a616-496c-9731-f6df2ea958a1', '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'goal-catalog-test@example.com', '',
    '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.football_leagues (id, name) values (99000910, 'Catalog test league');
insert into public.football_seasons (id, league_id, name) values (99000911, 99000910, '2026');
insert into public.football_teams (id, name, api_football_id) values
  (99000912, 'Samplebridge United', 999999912), (99000913, 'Exampleborough', 999999913),
  (99000914, 'Duplicate Athletic', 999999914), (99000915, 'Duplicate Athletic', 999999915),
  (99000916, 'Archived Town', null);
insert into public.football_players (id, display_name, api_football_id)
values (99000917, 'Testiano Testson', 999999917), (99000918, 'A. Example', 999999918);
insert into public.football_fixtures
  (id, league_id, season_id, state_id, state_code, name, starts_at, is_live)
values (99000919, 99000910, 99000911, 1, 'NS', 'Catalog test game', now(), false);
insert into public.football_fixture_participants (fixture_id, team_id, location)
values (99000919, 99000912, 'home'), (99000919, 99000913, 'away');

do $test$
declare
  reader constant uuid := 'ac7b44d0-a616-496c-9731-f6df2ea958a1';
  payload jsonb := '{
    "language":"en","topicKey":"global:catalog","category":"match","importance":91,
    "headline":"Testiano Testson signs for Samplebridge United","summary":"Test summary",
    "summaryBullets":["Test bullet"],"primaryUrl":"https://example.com/goal-catalog",
    "confidence":0.91,"isBreaking":true,"model":"test","searchResponseId":"catalog-research",
    "summaryResponseId":"catalog-summary","sources":[{"position":1,
    "url":"https://example.com/goal-catalog","title":"Test","domain":"example.com"}]
  }';
  english uuid;
  thai uuid;
  noise uuid;
  league_story uuid;
begin
  perform public.set_user_favorite(reader, 'team', 99000912, true);
  perform public.set_user_favorite(reader, 'player', 99000917, true);
  payload := payload || jsonb_build_object('sourceFingerprint', repeat('ed', 32));
  thai := public.upsert_news_article(payload || jsonb_build_object(
    'language', 'th', 'headline', 'ข่าวทดสอบ', 'sourceFingerprint', repeat('e1', 32)));
  english := public.upsert_news_article(payload);
  perform public.upsert_news_article(payload);
  if not exists (select 1 from public.get_related_news_ids(99000919, 'th', 8) where article_id=thai)
     or not exists (select 1 from public.get_related_news_ids(99000919, 'en', 8) where article_id=english)
    then raise exception 'Both translations must match the team in the fixture'; end if;
  if not exists (select 1 from public.get_personalized_news_ids(reader, 'th', 5) where article_id=thai
      and reasons @> array['favorite_team','favorite_player'])
    then raise exception 'Favorite player and team should explain a matching story'; end if;
  if has_table_privilege('authenticated', 'app_private.news_catalog_mentions', 'select')
     or has_function_privilege('anon', 'app_private.index_news_mentions(uuid[])', 'execute')
     or exists(select 1 from public.news_entity_links where article_id in (english, thai))
     or exists(select 1 from public.get_news_notification_user_ids(english) where user_id=reader)
    then raise exception 'Inferred topics must stay private and never drive push'; end if;

  noise := public.upsert_news_article(payload || jsonb_build_object(
    'language','th','headline','ข่าวอื่น','sourceFingerprint',repeat('e2',32),
    'sources', payload->'sources' || '[{"position":2,"url":"https://example.com/other","title":"Other","domain":"example.com"}]'::jsonb));
  if exists(select 1 from public.get_related_news_ids(99000919, 'th', 8) where article_id=noise)
    then raise exception 'A shared primary URL alone does not establish a translation'; end if;
  noise := public.upsert_news_article(payload || jsonb_build_object(
    'headline','Samplebridge United U21, Duplicate Athletic, A. Example, Archived Town and Exampleborough',
    'sourceFingerprint',repeat('e3',32),'searchResponseId','catalog-other'));
  if exists(select 1 from app_private.news_catalog_mentions where article_id=noise)
    then raise exception 'Ambiguous, abbreviated, youth, archived and unscoped names must be skipped'; end if;
  league_story := public.upsert_news_article(payload || jsonb_build_object(
    'headline','Exampleborough win','topicKey','league:99000910','sourceFingerprint',repeat('e4',32),
    'entities','[{"entityType":"league","entityId":99000910,"relevance":1}]'::jsonb));
  if not exists(select 1 from app_private.news_catalog_mentions
      where article_id=league_story and entity_id=99000913)
    then raise exception 'League participation must corroborate single-word club names'; end if;
  perform public.upsert_news_article(payload || jsonb_build_object(
    'headline','A new result','topicKey','global:other','sourceFingerprint',repeat('e4',32)));
  if not exists(select 1 from public.news_entity_links where article_id=league_story and entity_id=99000910)
     or exists(select 1 from app_private.news_catalog_mentions where article_id=league_story)
    then raise exception 'Repeated sources must retain explicit topics but refresh headline matches'; end if;
  update public.news_articles set status='retracted' where id=english;
  perform public.upsert_news_article(payload);
  if exists(select 1 from public.get_related_news_ids(99000919, 'en', 8) where article_id=english)
     or exists(select 1 from public.get_related_news_ids(99000919, 'th', 8) where article_id=thai)
    then raise exception 'A retracted source must not be republished or lend matches'; end if;
end
$test$;

select 'News catalog and notification isolation checks passed' as result;
rollback;
