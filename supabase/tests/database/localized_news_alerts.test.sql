begin;

-- Clone the installed functions against session-only tables. No real accounts,
-- notification rows, triggers, queue entries or device tokens are touched.
create temporary table profiles (like public.profiles including defaults);
create temporary table notification_preferences (like public.notification_preferences including defaults);
create temporary table news_articles (like public.news_articles including defaults);
create temporary table news_sources (like public.news_sources including defaults);
create temporary table news_entity_links (like public.news_entity_links including defaults);
create temporary table user_favorites (like public.user_favorites including defaults);
create temporary table notifications (like public.notifications including defaults including indexes);

do $test$
declare
  signature text;
  definition text;
  relation_name text;
begin
  foreach signature in array array[
    'app_private.news_alert_translation(uuid)',
    'public.get_news_notification_user_ids(uuid,uuid,integer)',
    'public.stage_news_notifications(uuid,uuid[])',
    'public.can_deliver_news_notification(uuid,uuid)'
  ] loop
    if has_function_privilege('authenticated',signature,'execute')
      or has_function_privilege('anon',signature,'execute')
      or not has_function_privilege('service_role',signature,'execute')
    then raise exception 'Unexpected RPC access: %',signature; end if;
    definition := pg_get_functiondef(signature::regprocedure);
    definition := replace(definition, 'app_private.news_alert_translation', 'pg_temp.news_alert_translation');
    definition := replace(definition, 'FUNCTION public.', 'FUNCTION pg_temp.');
    foreach relation_name in array array['profiles','notification_preferences','news_articles',
      'news_sources','news_entity_links','user_favorites','notifications']
    loop
      definition := replace(definition, 'public.' || relation_name, 'pg_temp.' || relation_name);
    end loop;
    if definition not like 'CREATE OR REPLACE FUNCTION pg_temp.%' or position('public.' in definition) > 0
      then raise exception 'Unisolated test function'; end if;
    definition := replace(definition, 'app_private.news_notification_scheduled_for(p)',
      'app_private.news_notification_scheduled_for(jsonb_populate_record(null::public.notification_preferences,to_jsonb(p)))');
    execute definition;
  end loop;
end;
$test$;

do $test$
declare
  en uuid := gen_random_uuid();
  th uuid := gen_random_uuid();
  off_user uuid := gen_random_uuid();
  users uuid[] := array[en,th,off_user];
  story_en uuid := gen_random_uuid();
  story_th uuid := gen_random_uuid();
  second_story uuid := gen_random_uuid();
  third_story uuid := gen_random_uuid();
  pending pg_temp.notifications;
begin
  insert into pg_temp.profiles(user_id,locale) values (en,'en-US'),(th,'th-TH'),(off_user,'en-US');
  insert into pg_temp.notification_preferences(user_id,news_breaking,trending_news,quiet_hours_enabled)
    values (en,false,true,false),(th,true,true,false),(off_user,false,false,false);
  insert into pg_temp.user_favorites(user_id,entity_type,entity_id)
    select u,'team',42 from unnest(users) u;
  insert into pg_temp.news_articles(id,language,topic_key,category,headline,summary,summary_bullets,
    primary_url,source_fingerprint,source_count,importance,confidence,is_breaking,model,
    search_response_id,summary_response_id)
    select id,lang,'team:42','breaking','Test '||lang,'Summary','["test"]',
      'https://example.org/a',repeat('x',64),3,95,0.9,true,'test',research,'test'
    from (values (story_en,'en','search'),(story_th,'th','search'),
      (second_story,'en','other'),(third_story,'th','third')) v(id,lang,research);
  insert into pg_temp.news_sources(article_id,position,url,title,domain)
    select a.id,i,'https://example.org/'||i,'Test','example.org'
    from pg_temp.news_articles a cross join generate_series(1,3) i;
  insert into pg_temp.news_entity_links(article_id,entity_type,entity_id,relevance)
    select a.id,'team',42,1 from pg_temp.news_articles a;
  if (select count(*) from pg_temp.get_news_notification_user_ids(story_th,null,251)) <> 2
    then raise exception 'Incorrect audience'; end if;
  if pg_temp.stage_news_notifications(story_th,users) <> 2 then raise exception 'Missing alerts'; end if;
  if pg_temp.stage_news_notifications(story_en,users) <> 0 then raise exception 'Duplicate translation'; end if;
  if not exists(select 1 from pg_temp.notifications where user_id=en and category='trending_news'
    and data->>'articleId'=story_en::text and data->>'language'='en' and body='Test en')
    or not exists(select 1 from pg_temp.notifications where user_id=th and category='breaking_news'
      and data->>'articleId'=story_th::text and data->>'language'='th' and body='Test th')
    or exists(select 1 from pg_temp.notifications where user_id=off_user)
    then raise exception 'Wrong language, opt-in or category'; end if;
  update pg_temp.notifications set status='sending' where user_id=en returning * into pending;
  if not pg_temp.can_deliver_news_notification(pending.id,pending.generation_id)
    or pg_temp.can_deliver_news_notification(pending.id,gen_random_uuid())
    then raise exception 'Incorrect generation check'; end if;
  update pg_temp.news_articles set status='retracted' where id=story_en;
  if pg_temp.can_deliver_news_notification(pending.id,pending.generation_id)
    then raise exception 'Retracted alert'; end if;
  update pg_temp.news_articles set status='published' where id=story_en;
  delete from pg_temp.user_favorites where user_id=en;
  if pg_temp.can_deliver_news_notification(pending.id,pending.generation_id)
    then raise exception 'Removed favorite'; end if;
  if pg_temp.stage_news_notifications(second_story,users) <> 1 then raise exception 'Missing fallback'; end if;
  if pg_temp.stage_news_notifications(third_story,users) <> 0 then raise exception 'Daily cap'; end if;
  update pg_temp.news_sources set url='https://example.org/other' where article_id=story_en and position=1;
  if pg_temp.news_alert_translation(story_en) is not null then raise exception 'Mismatched citations'; end if;
  update pg_temp.news_articles set expires_at=now()-interval '1 minute' where id=third_story;
  if exists(select from pg_temp.get_news_notification_user_ids(third_story,null,251))
    then raise exception 'Expired story'; end if;
end;
$test$;

rollback;
