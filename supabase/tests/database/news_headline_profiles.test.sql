begin;
do $test$
declare
  article uuid;
  names text[];
begin
  if has_function_privilege('anon','public.get_news_headline_profiles(uuid)','execute')
    or has_function_privilege('authenticated','public.get_news_headline_profiles(uuid)','execute')
    or not has_function_privilege('service_role','public.get_news_headline_profiles(uuid)','execute')
    then raise exception 'Headline lookup must stay service-only'; end if;
  if exists(select from public.get_news_headline_profiles(null)) then raise exception 'Empty input leaked profiles'; end if;

  insert into public.football_teams(id,name,api_football_id)
    values(99000610,'Sampleford City',199000610),(99000611,'Archived Albion',null);
  insert into public.football_leagues(id,name,api_football_id,country_name)
    values(99000612,'Example Competition',199000612,'Wales'),(99000613,'Other Cup',199000613,'England');
  insert into public.football_players(id,display_name,api_football_id)
    values(99000614,'Example Smith',199000614);
  insert into public.news_articles(language,topic_key,category,headline,summary,summary_bullets,
    primary_url,source_fingerprint,source_count,importance,confidence,model,search_response_id,summary_response_id)
  values ('en','league:99000613','match','Example Smith signs for Sampleford City in Example Competition, leaving Archived Albion',
    'Summary','["Details"]','https://example.com/test',repeat('a9',32),1,50,0.8,'test','lookup-test','lookup-test')
  returning id into article;
  insert into public.news_entity_links(article_id,entity_type,entity_id,relevance)
    values(article,'league',99000613,1);
  perform app_private.index_news_mentions(array[article]);
  -- Simulate a catalog entry being archived after indexing.
  insert into app_private.news_catalog_mentions(article_id,entity_type,entity_id)
    values(article,'team',99000611);
  select array_agg(name order by ordinal) into names
    from public.get_news_headline_profiles(article) with ordinality as p(kind,id,name,country,ordinal);
  if names is distinct from array['Example Smith','Sampleford City','Example Competition']
    then raise exception 'Wrong headline profiles or order %',names; end if;
  if not exists(select from public.get_news_headline_profiles(article)
    where entity_type='league' and entity_id=99000612 and country_name='Wales')
    then raise exception 'Lost league country or internal ID'; end if;
  update public.news_articles set status='retracted' where id=article;
  if exists(select from public.get_news_headline_profiles(article)) then raise exception 'Retracted story'; end if;
  update public.news_articles set status='published',expires_at=now()-interval '1 minute' where id=article;
  if exists(select from public.get_news_headline_profiles(article)) then raise exception 'Expired story'; end if;
end;
$test$;
rollback;
