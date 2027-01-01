begin;

-- Exercise the installed RPCs with session-only articles and no real accounts.
create temporary table news_articles (like public.news_articles including defaults);
create temporary table news_engagements (like public.news_engagements including defaults including indexes);

do $test$
declare
  definition text;
  rpc text;
  reader uuid := gen_random_uuid();
  other_reader uuid := gen_random_uuid();
  article uuid := gen_random_uuid();
  extra uuid := gen_random_uuid();
begin
  foreach rpc in array array['public.record_news_engagement(uuid,uuid)','public.record_my_news_engagement(uuid)'] loop
    if has_function_privilege('anon',rpc,'execute') or
       has_function_privilege('authenticated',rpc,'execute') <> (rpc like 'public.record_my_%')
       then raise exception 'Unexpected engagement grants for %',rpc; end if;
    definition := replace(pg_get_functiondef(rpc::regprocedure),'public.','pg_temp.');
    if definition not like 'CREATE OR REPLACE FUNCTION pg_temp.%'
      then raise exception 'Unisolated RPC'; end if;
    execute definition;
  end loop;

  insert into pg_temp.news_articles(id, language,topic_key,category,headline,summary,summary_bullets,
    primary_url,source_fingerprint,source_count,importance,confidence,model,search_response_id,summary_response_id)
  select id,'en','general','match','Example FC wins','Summary','["Result"]','https://example.com/sports',
    repeat(md5(id::text),2),1,50,0.9,'test','test','test' from unnest(array[article,extra]) id;

  perform set_config('request.jwt.claim.sub',reader::text,true);
  perform pg_temp.record_my_news_engagement(article);
  perform pg_temp.record_my_news_engagement(article);
  if (select count(*) from pg_temp.news_engagements where user_id=reader and article_id=article)<>1
    then raise exception 'Repeated open was not counted once'; end if;
  insert into pg_temp.news_engagements(user_id,article_id)
    select reader,gen_random_uuid() from generate_series(1,49);
  perform pg_temp.record_my_news_engagement(article);
  begin
    perform pg_temp.record_my_news_engagement(extra);
    raise exception using errcode='P0099', message='Accepted the 51st distinct article';
  exception when sqlstate 'P0001' then null;
  end;

  perform set_config('request.jwt.claim.sub',other_reader::text,true);
  perform pg_temp.record_my_news_engagement(article);
  if not exists(select from pg_temp.news_engagements where user_id=other_reader and article_id=article)
    then raise exception 'Second member lost their open'; end if;
  update pg_temp.news_articles set status='retracted' where id=extra;
  begin
    perform pg_temp.record_my_news_engagement(extra);
    raise exception 'Accepted a retracted article';
  exception when no_data_found then null;
  end;
  update pg_temp.news_articles set status='published',expires_at=now() where id=extra;
  begin
    perform pg_temp.record_my_news_engagement(extra);
    raise exception 'Accepted an expired article before retention cleanup';
  exception when no_data_found then null;
  end;
  if exists(select from pg_temp.news_engagements where article_id=extra)
    then raise exception 'Rejected opens must not count'; end if;
end;
$test$;
rollback;
