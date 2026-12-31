begin;

-- Linked Cloud already has news and fixtures. Everything here, including the reader, rolls back.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data,
    raw_user_meta_data, created_at, updated_at)
values ('ac7b44d0-a616-496c-9731-f6df2ea958a1', '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'goal-catalog-test@example.com', '',
    '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.football_leagues (id, name, api_football_id) values
  (99000910, 'Catalog Test League', 999999910),
  (99000920, 'Duplicate Test Cup', 999999920),
  (99000921, 'Duplicate Test Cup', 999999921),
  (99000922, 'Archived Test Cup', null),
  (99000923, 'Exampleborough', 999999923),
  (99000924, 'Bridgeland Cup', 999999924),
  (99000925, 'North Bridgeland Cup', 999999925);
insert into public.football_seasons (id, league_id, name) values (99000911, 99000910, '2026');
insert into public.football_teams (id, name, api_football_id) values
  (99000912, 'Samplebridge United', 999999912), (99000913, 'Exampleborough', 999999913),
  (99000914, 'Duplicate Athletic', 999999914), (99000915, 'Duplicate Athletic', 999999915),
  (99000916, 'Archived Town', null);
insert into public.football_players (id, display_name, api_football_id)
values (99000917, 'Testiano Testson', 999999917), (99000918, 'A. Example', 999999918);
insert into public.football_fixtures
  (id, league_id, season_id, state_id, state_code, name, starts_at, is_live, api_football_id)
values (99000919, 99000910, 99000911, 1, 'NS', 'Catalog test game', now(), false, 999999919);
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
  league_en uuid;
  league_th uuid;
  first_topic text;
  other_topic text;
begin
  perform public.set_user_favorite(reader, 'team', 99000912, true);
  perform public.set_user_favorite(reader, 'player', 99000917, true);
  perform public.set_user_favorite(reader, 'team', 99000916, true);
  if has_function_privilege('authenticated','public.get_news_ingestion_topics_v2(integer,boolean)','execute')
    or has_function_privilege('anon','public.get_news_ingestion_topics_v2(integer,boolean)','execute')
    or not has_function_privilege('service_role','public.get_news_ingestion_topics_v2(integer,boolean)','execute')
    then raise exception 'Topic selection must stay service-only'; end if;
  if exists(select 1 from public.get_news_ingestion_topics_v2(50,true) t
            where t.topic_key='team:99000916' or not exists (
              select 1 from public.user_favorites f
              where f.entity_type=t.entity_type and f.entity_id=t.entity_id))
    then raise exception 'An archived favorite or fixture topic used a reserved slot'; end if;
  select topic_key into first_topic from public.get_news_ingestion_topics_v2(1,true);
  if first_topic is null or (select count(*) from public.get_news_ingestion_topics_v2(2,false)) <> 2
    or (select count(*) from public.get_news_ingestion_topics_v2(2,false) t
        where exists (select 1 from public.user_favorites f
                      where f.entity_type=t.entity_type and f.entity_id=t.entity_id)) <> 1
    then raise exception 'A two-slot budget must include one favorite and one upcoming fixture topic'; end if;
  insert into public.news_ingestion_runs(correlation_id,topic_key,language,status)
    values('ac7b44d0-a616-496c-9731-f6df2ea958a2',first_topic,'th','completed');
  if (select topic_key from public.get_news_ingestion_topics_v2(1,true)) is distinct from first_topic
    then raise exception 'A same-day replay must keep its chosen favorite'; end if;
  update public.news_ingestion_runs set created_at=now()-interval '1 day'
    where correlation_id='ac7b44d0-a616-496c-9731-f6df2ea958a2';
  select topic_key into other_topic from public.get_news_ingestion_topics_v2(1,true);
  if other_topic is null or other_topic=first_topic
    then raise exception 'Other favorites must get a turn before repeating yesterday’s topic'; end if;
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

  perform public.set_user_favorite(reader, 'league', 99000910, true);
  payload := payload || jsonb_build_object('searchResponseId','catalog-league');
  league_th := public.upsert_news_article(payload || jsonb_build_object(
    'language','th','headline','ผลการแข่งขันลีกทดสอบ','sourceFingerprint',repeat('e5',32)));
  league_en := public.upsert_news_article(payload || jsonb_build_object(
    'headline','Catalog Test League announces its schedule','sourceFingerprint',repeat('e6',32)));
  if not exists(select 1 from public.get_related_news_ids(99000919,'en',8) where article_id=league_en)
    or not exists(select 1 from public.get_related_news_ids(99000919,'th',8) where article_id=league_th)
    or not exists(select 1 from public.get_personalized_news_ids(reader,'th',8)
                  where article_id=league_th and reasons @> array['favorite_league'])
    then raise exception 'A unique league name must work in both translations'; end if;
  if exists(select 1 from public.news_entity_links where article_id in (league_en,league_th))
    or exists(select 1 from public.get_news_notification_user_ids(league_th) where user_id=reader)
    then raise exception 'Inferred league links must never trigger notifications'; end if;
  noise := public.upsert_news_article(payload || jsonb_build_object(
    'headline','Duplicate Test Cup, Archived Test Cup and Exampleborough return',
    'sourceFingerprint',repeat('e7',32),'searchResponseId','catalog-ambiguous'));
  if exists(select 1 from app_private.news_catalog_mentions where article_id=noise)
    then raise exception 'Do not guess ambiguous, archived or one-word leagues'; end if;
  noise := public.upsert_news_article(payload || jsonb_build_object(
    'headline','North Bridgeland Cup schedule confirmed','sourceFingerprint',repeat('e8',32),
    'searchResponseId','catalog-longer'));
  if not exists(select 1 from app_private.news_catalog_mentions where article_id=noise
                and entity_type='league' and entity_id=99000925)
    or exists(select 1 from app_private.news_catalog_mentions where article_id=noise and entity_id=99000924)
    then raise exception 'Do not infer a shorter league name embedded in another league'; end if;
end
$test$;

select 'News catalog and notification isolation checks passed' as result;
rollback;
