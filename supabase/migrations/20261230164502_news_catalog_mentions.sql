-- Keep headline matches away from editorial tags and all notification fanout.
-- Team and player IDs are Goal catalog IDs, never upstream API-Football IDs.
create table app_private.news_catalog_mentions (
  article_id uuid not null references public.news_articles(id) on delete cascade,
  entity_type text not null check (entity_type in ('team', 'player')),
  entity_id bigint not null,
  primary key (article_id, entity_type, entity_id)
);
revoke all on app_private.news_catalog_mentions from public, anon, authenticated;
create index news_catalog_mentions_entity_idx
  on app_private.news_catalog_mentions (entity_type, entity_id, article_id);
create index news_translation_idx on public.news_articles (search_response_id, language)
  where status = 'published';
create index football_news_team_name_idx on public.football_teams (name)
  where api_football_id is not null;
create index football_news_player_name_idx on public.football_players (display_name)
  where api_football_id is not null;

create function app_private.index_news_mentions(p_ids uuid[])
returns void language plpgsql set search_path = '' as $$
begin
  delete from app_private.news_catalog_mentions where article_id = any(p_ids);

  -- Generate short, case-sensitive phrases once per headline. Do not compare every
  -- fixture or article to every catalog entry, or guess a player from a surname.
  with stories as (
    select a.id, regexp_split_to_array(regexp_replace(a.headline, '[''’]s\M', '', 'g'),
      '[^[:alnum:]’''-]+') as words
    from public.news_articles a
    where a.id = any(p_ids) and a.language = 'en'
      and a.status = 'published' and a.expires_at > now()
      and a.headline !~* '\m(women|ladies|youth|reserves?|U-?[0-9]+|under[- ]?[0-9]+)\M'
      and not exists (
        select 1 from public.news_entity_links t
        join public.football_leagues l on l.id = t.entity_id
        where t.article_id = a.id and t.entity_type = 'league'
          and l.name ~* '\m(women|ladies|youth|reserves?|U-?[0-9]+|under[- ]?[0-9]+)\M'
      )
  ), phrases as materialized (
    select distinct s.id, array_to_string(s.words[i:i+n], ' ') as label
    from stories s, lateral generate_subscripts(s.words, 1) i,
      lateral generate_series(0, least(4, cardinality(s.words) - i)) n
    where coalesce(s.words[i+n+1], '') !~* '^(FC|B|II|III|United|City|Town)$'
  ), candidates as (
    select p.id, p.label, 'team' as kind, t.id as catalog_id
    from phrases p join public.football_teams t on t.name = p.label
    where t.api_football_id is not null
    union all
    select p.id, p.label, 'player', f.id
    from phrases p join public.football_players f on f.display_name = p.label
    where f.api_football_id is not null
  ), unambiguous as materialized (
    select id, label, min(kind) as kind, min(catalog_id) as catalog_id
    from candidates
    where label ~ '^[[:upper:]][[:alpha:]]+[[:alpha:] ’''-]+$'
      and char_length(label) between 6 and 80
    group by id, label having count(*) = 1
  )
  insert into app_private.news_catalog_mentions (article_id, entity_type, entity_id)
  select c.id, c.kind, c.catalog_id
  from unambiguous c
  where c.label like '% %' or (c.kind = 'team' and exists (
    select 1 from public.news_entity_links topic
    join public.football_fixtures f on f.league_id = topic.entity_id
    join public.football_fixture_participants fp on fp.fixture_id = f.id
    where topic.article_id = c.id and topic.entity_type = 'league' and fp.team_id = c.catalog_id
  ));
end;
$$;
revoke all on function app_private.index_news_mentions(uuid[]) from public, anon, authenticated;

-- The Thai digest can arrive first. Pair only stories from the same research
-- with identical citations. Check visibility at read time, including retractions.
create view app_private.news_read_links with (security_invoker = true) as
  with inferred as (
    select target.id as article_id, m.entity_type, m.entity_id
    from app_private.news_catalog_mentions m
    join public.news_articles src on src.id = m.article_id
    join public.news_articles target on target.search_response_id = src.search_response_id
      and target.topic_key = src.topic_key and target.primary_url = src.primary_url
      and target.status = 'published' and target.expires_at > now()
    where src.status = 'published' and src.expires_at > now()
      and (target.id = src.id or (target.language = 'th' and src.search_response_id <> ''
        and target.source_count = src.source_count
        and (select array_agg(s.url order by s.url) from public.news_sources s
          where s.article_id = target.id)
          = (select array_agg(s.url order by s.url) from public.news_sources s
            where s.article_id = src.id)))
  )
  select t.article_id, t.entity_type, t.entity_id, t.relevance from public.news_entity_links t
  union all
  select distinct i.article_id, i.entity_type, i.entity_id, 0.8::numeric
  from inferred i
  where not exists (
    select 1 from public.news_entity_links t where t.article_id = i.article_id
      and t.entity_type = i.entity_type and t.entity_id = i.entity_id
  );
revoke all on app_private.news_read_links from public, anon, authenticated;

select app_private.index_news_mentions(array(
  select id from public.news_articles where status = 'published' and language = 'en' and expires_at > now()
));

CREATE OR REPLACE FUNCTION public.upsert_news_article(p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $$
declare
  article_id_value uuid;
  source jsonb;
  entity jsonb;
  entity_type_value text;
  entity_id_value bigint;
  relevance_value numeric;
begin
  if jsonb_typeof(p_payload -> 'sources') <> 'array'
    or jsonb_array_length(p_payload -> 'sources') not between 1 and 10
    or jsonb_typeof(p_payload -> 'summaryBullets') <> 'array'
    or jsonb_array_length(p_payload -> 'summaryBullets') not between 1 and 5
    or jsonb_typeof(coalesce(p_payload -> 'entities', '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid news article payload';
  end if;

  insert into public.news_articles as article (
    language, topic_key, category, headline, summary, summary_bullets, primary_url,
    source_fingerprint, source_count, importance, confidence, is_breaking,
    model, search_response_id, summary_response_id, input_tokens, output_tokens,
    discovered_at, expires_at
  ) values (
    p_payload ->> 'language', p_payload ->> 'topicKey', p_payload ->> 'category',
    p_payload ->> 'headline', p_payload ->> 'summary', p_payload -> 'summaryBullets',
    p_payload ->> 'primaryUrl', p_payload ->> 'sourceFingerprint',
    jsonb_array_length(p_payload -> 'sources'), (p_payload ->> 'importance')::integer,
    (p_payload ->> 'confidence')::numeric, coalesce((p_payload ->> 'isBreaking')::boolean, false),
    p_payload ->> 'model', p_payload ->> 'searchResponseId', p_payload ->> 'summaryResponseId',
    coalesce((p_payload ->> 'inputTokens')::integer, 0),
    coalesce((p_payload ->> 'outputTokens')::integer, 0),
    coalesce((p_payload ->> 'discoveredAt')::timestamptz, timezone('utc', now())),
    timezone('utc', now()) + interval '90 days'
  )
  on conflict (language, source_fingerprint) do update set
    topic_key = excluded.topic_key, category = excluded.category,
    headline = excluded.headline, summary = excluded.summary,
    summary_bullets = excluded.summary_bullets, primary_url = excluded.primary_url,
    source_count = excluded.source_count, importance = greatest(article.importance, excluded.importance),
    confidence = excluded.confidence, is_breaking = article.is_breaking or excluded.is_breaking,
    model = excluded.model,
    search_response_id = excluded.search_response_id,
    summary_response_id = excluded.summary_response_id,
    input_tokens = article.input_tokens + excluded.input_tokens,
    output_tokens = article.output_tokens + excluded.output_tokens,
    expires_at = excluded.expires_at
  where article.status <> 'retracted'
  returning id into article_id_value;

  -- A subsequent search finding the URL again cannot undo an editorial retraction.
  if article_id_value is null then
    return (select id from public.news_articles where language = p_payload ->> 'language'
      and source_fingerprint = p_payload ->> 'sourceFingerprint');
  end if;

  delete from public.news_sources where article_id = article_id_value;
  for source in select value from jsonb_array_elements(p_payload -> 'sources')
  loop
    if coalesce(source ->> 'url', '') !~ '^https://' then
      raise exception 'News sources must use HTTPS';
    end if;
    insert into public.news_sources (article_id, position, url, title, domain)
    values (
      article_id_value, (source ->> 'position')::integer, source ->> 'url',
      source ->> 'title', source ->> 'domain'
    );
  end loop;

  -- One source can be discovered for several topics. A global run must not
  -- erase previous explicit tags. Respect the 20 entity response contract.
  for entity in select value from jsonb_array_elements(coalesce(p_payload -> 'entities', '[]'::jsonb))
  loop
    entity_type_value := entity ->> 'entityType';
    entity_id_value := (entity ->> 'entityId')::bigint;
    relevance_value := (entity ->> 'relevance')::numeric;
    if entity_type_value is null or entity_type_value not in ('team', 'player', 'league')
      or entity_id_value is null or entity_id_value < 1
      or relevance_value is null or relevance_value not between 0 and 1 then
      raise exception 'Invalid news entity';
    end if;
    insert into public.news_entity_links (article_id, entity_type, entity_id, relevance)
    select article_id_value, entity_type_value, entity_id_value, relevance_value
    where (select count(*) from public.news_entity_links where article_id = article_id_value) < 20
    on conflict (article_id, entity_type, entity_id) do update
      set relevance = greatest(news_entity_links.relevance, excluded.relevance);
  end loop;
  if p_payload ->> 'language' = 'en' then
    perform app_private.index_news_mentions(array[article_id_value]);
  end if;
  return article_id_value;
end;
$$;

CREATE OR REPLACE FUNCTION public.get_personalized_news_ids(p_user_id uuid, p_language text DEFAULT 'th'::text, p_limit integer DEFAULT 20)
 RETURNS TABLE(article_id uuid, reasons text[])
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
as $$
  with engagement as (
    select item.article_id, count(*)::integer as views
    from public.news_engagements item group by item.article_id
  ), ranked as (
    select article.id as article_id,
      coalesce(
        array_agg(distinct ('favorite_' || link.entity_type)::text)
          filter (where favorite.user_id is not null),
        array['trending']::text[]
      ) as reasons,
      count(favorite.user_id) as affinity,
      article.importance + least(coalesce(engagement.views, 0), 100) as score,
      article.discovered_at
    from public.news_articles article
    left join app_private.news_read_links link on link.article_id = article.id
    left join public.user_favorites favorite
      on favorite.user_id = p_user_id and favorite.entity_type = link.entity_type
      and favorite.entity_id = link.entity_id
    left join engagement on engagement.article_id = article.id
    where article.status = 'published'
      and article.language = p_language
      and article.expires_at > timezone('utc', now())
    group by article.id, article.importance, article.discovered_at, engagement.views
  )
  select ranked.article_id, ranked.reasons from ranked
  order by ranked.affinity desc, ranked.score desc, ranked.discovered_at desc, ranked.article_id
  limit least(greatest(p_limit, 1), 50);
$$;

CREATE OR REPLACE FUNCTION public.get_related_news_ids(p_fixture_id bigint, p_language text DEFAULT 'th'::text, p_limit integer DEFAULT 8)
 RETURNS TABLE(article_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
as $$
  with fixture_entities as (
    select 'league'::text as entity_type, fixture.league_id as entity_id
    from public.football_fixtures fixture where fixture.id = p_fixture_id
    union
    select 'team', participant.team_id from public.football_fixture_participants participant
    where participant.fixture_id = p_fixture_id
    union
    select 'player', lineup.player_id from public.football_fixture_lineups lineup
    where lineup.fixture_id = p_fixture_id
  )
  select article.id
  from public.news_articles article
  join app_private.news_read_links link on link.article_id = article.id
  join fixture_entities entity
    on entity.entity_type = link.entity_type and entity.entity_id = link.entity_id
    where article.status = 'published'
      and article.language = p_language
      and article.expires_at > timezone('utc', now())
  group by article.id, article.importance, article.discovered_at
  order by bool_or(link.entity_type in ('team', 'player')) desc, max(link.relevance) desc,
    article.discovered_at desc, article.importance desc, article.id
  limit least(greatest(p_limit, 1), 20);
$$;
