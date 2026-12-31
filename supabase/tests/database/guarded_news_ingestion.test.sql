begin;

select plan(25);
select ok(
  not has_function_privilege('anon','public.reserve_news_ingestion_v2(uuid,text,text,integer,text)','execute')
  and not has_function_privilege('authenticated','public.reserve_news_ingestion_v2(uuid,text,text,integer,text)','execute'),
  'only trusted workers can reserve a claim'
);
select ok(
  not has_function_privilege('anon','public.finish_news_ingestion_v2(uuid,integer,text,integer,jsonb,jsonb,text,boolean)','execute')
  and not has_function_privilege('authenticated','public.finish_news_ingestion_v2(uuid,integer,text,integer,jsonb,jsonb,text,boolean)','execute'),
  'clients cannot finish a run or write the ledgers'
);

set local role service_role;

-- Use test-specific IDs. All writes, including budget reservations, roll back.
create temp table news_attempt_test as
select gen_random_uuid() as id, kind,
  'news-guard-' || gen_random_uuid()::text as msg,
  'global:guard-' || gen_random_uuid()::text as topic
from unnest(array['success','stale','terminal','retry']) kind;
alter table news_attempt_test add column payload jsonb;
alter table news_attempt_test add column articles jsonb;
update news_attempt_test set
  payload = jsonb_build_object('correlationId',id,'topicKey',topic,'language','th'),
  articles = jsonb_build_array(jsonb_build_object(
    'language','th','topicKey',topic,'category','general','importance',65,
    'headline','ข่าวทดสอบ','summary','สรุปข่าวทดสอบ','summaryBullets',jsonb_build_array('สรุป'),
    'primaryUrl','https://example.com/test','sourceFingerprint',repeat(md5(id::text),2),
    'confidence',0.9,'model','test','searchResponseId',msg,'summaryResponseId','test-summary',
    'inputTokens',5,'outputTokens',12,
    'sources',jsonb_build_array(jsonb_build_object('position',1,'url','https://example.com/test',
      'title','Source','domain','example.com'))));

select is(
  (select c.attempt_count from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg) c where kind='success'),
  1, 'an initial claim returns its attempt number'
);
select is(
  (select c.outcome from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg) c where kind='success'),
  'in_progress', 'concurrent delivery does not start a second generation'
);
select throws_ok(
  $$select public.finish_news_ingestion_v2(id,1,msg,1,payload,
      articles || '[{"topicKey":"wrong"}]'::jsonb,null,false)
    from news_attempt_test where kind='success'$$,
  'P0001', 'Invalid news article topic', 'a bad second article aborts the entire transaction'
);
select ok(
  not exists(select 1 from public.news_articles where topic_key = (select topic from news_attempt_test where kind='success'))
  and (select status from public.news_ingestion_runs where correlation_id=(select id from news_attempt_test where kind='success'))='running',
  'a rejected batch published no article and retained the claim'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,articles,null,false)->>'outcome'
    from news_attempt_test where kind='success'),
  'completed', 'the batch commits'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,articles,null,false)->>'outcome'
    from news_attempt_test where kind='success'),
  'already_processed', 'a lost completion response can be replayed'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','OPENAI_TIMEOUT',true)->>'outcome'
    from news_attempt_test where kind='success'),
  'already_processed', 'a late failure cannot overwrite committed success'
);
select ok(
  (select r.status='completed' and r.article_count=1 and a.input_tokens=5
    and public.is_news_ingestion_processed(t.msg, 'news-ingestion:'||t.id::text)
    from news_attempt_test t join public.news_ingestion_runs r on r.correlation_id=t.id
    join public.news_articles a on a.topic_key=t.topic where kind='success'),
  'article usage and ledger are committed exactly once'
);
select is(
  (select c.outcome from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg||'-again') c where kind='success'),
  'already_processed', 'another message with the same correlation cannot reclaim success'
);

insert into public.news_ingestion_runs(correlation_id,topic_key,language,status,updated_at)
  select id,topic,'th','running',now()-interval '7 minutes' from news_attempt_test where kind='stale';
select is(
  (select c.attempt_count from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg) c where kind='stale'),
  2, 'a stale lease is reclaimed with a new attempt number'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,articles,null,false)->>'outcome'
    from news_attempt_test where kind='stale'),
  'stale_attempt', 'old success cannot publish after reclaim'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','OPENAI_KEY_EXPIRED',true)->>'outcome'
    from news_attempt_test where kind='stale'),
  'stale_attempt', 'old failure cannot close the new attempt'
);
select ok(
  (select r.status='running' and r.attempt_count=2 and not public.is_news_ingestion_processed(t.msg,'news-ingestion:'||t.id::text)
    and not exists(select 1 from public.news_articles where topic_key=t.topic)
    from news_attempt_test t join public.news_ingestion_runs r on t.id=r.correlation_id where kind='stale'),
  'a stale result leaves both current claim and ledgers untouched'
);

select is(
  (select c.outcome from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg) c where kind='terminal'),
  'claimed', 'terminal case obtains its own claim'
);
select throws_ok(
  $$select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','provider-private',true)
      from news_attempt_test where kind='terminal'$$,
  'P0001', 'Invalid news failure state', 'raw provider text cannot enter the failure ledger'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','OPENAI_KEY_EXPIRED',true)->>'outcome'
    from news_attempt_test where kind='terminal'),
  'failed', 'terminal error is persisted with its dead letter'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','OPENAI_KEY_EXPIRED',true)->>'outcome'
    from news_attempt_test where kind='terminal'),
  'already_processed', 'a lost terminal reply is safe to replay'
);
select ok(
  (select r.status='failed' and r.error_code='OPENAI_KEY_EXPIRED'
    and public.is_news_ingestion_processed(t.msg,'news-ingestion:'||t.id::text)
    and (select count(*) from app_private.dead_letter_events d
      where d.message_id=t.msg and d.error_message='OPENAI_KEY_EXPIRED')=1
    from news_attempt_test t join public.news_ingestion_runs r on t.id=r.correlation_id where kind='terminal'),
  'a terminal failure has one sanitized dead letter and a durable processed marker'
);
select is(
  (select c.outcome from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg||'-again') c where kind='terminal'),
  'already_processed', 'terminal redelivery cannot call the provider again'
);

select is(
  (select c.outcome from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg) c where kind='retry'),
  'claimed', 'retry case obtains its own claim'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','OPENAI_RATE_LIMITED',false)->>'outcome'
    from news_attempt_test where kind='retry'),
  'retryable_failure', 'a transient error does not close the job'
);
select is(
  (select public.finish_news_ingestion_v2(id,1,msg,1,payload,'[]','OPENAI_RATE_LIMITED',false)->>'outcome'
    from news_attempt_test where kind='retry'),
  'retryable_failure', 'retryable failure keeps the same result on lost reply'
);
select is(
  (select c.attempt_count from news_attempt_test t, lateral public.reserve_news_ingestion_v2(
    t.id,t.topic,'th',2147483647,t.msg) c where kind='retry'),
  2, 'a transient failure can be retried'
);
select * from finish();
rollback;
