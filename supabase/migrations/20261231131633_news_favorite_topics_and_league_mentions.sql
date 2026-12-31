-- Preserve the old RPC for already-deployed workers. Resolve provider-backed
-- GOAL identities before limiting the result, without passing user IDs to jobs.
create function public.get_news_ingestion_topics_v2(p_limit integer, p_favorites_only boolean)
returns table (topic_key text, entity_type text, entity_id bigint)
language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select least(greatest(p_limit, 1), 50) as slots,
      (now() at time zone 'UTC')::date as today
  ), games as materialized (
    select f.id, f.league_id from public.football_fixtures f
    where not p_favorites_only and f.api_football_id is not null
      and f.starts_at between now() - interval '1 day' and now() + interval '7 days'
  ), signals as (
    select f.entity_type, f.entity_id, true as is_favorite, count(*) * 10 as weight
    from public.user_favorites f group by f.entity_type, f.entity_id
    union all
    select 'team', p.team_id, false, 5 from games g
      join public.football_fixture_participants p on p.fixture_id = g.id
    union all
    select 'league', g.league_id, false, 3 from games g
  ), topics as (
    select s.entity_type || ':' || s.entity_id::text as topic_key,
      s.entity_type, s.entity_id, bool_or(s.is_favorite) as favorite, sum(s.weight) as priority
    from signals s
    group by s.entity_type, s.entity_id
  ), previous as (
    -- Today's runs must not change the order during a replay or a refused-job retry.
    select r.topic_key, max(r.created_at) as last_run
    from public.news_ingestion_runs r cross join bounds b
    where r.created_at < (b.today::timestamp at time zone 'UTC')
      and r.status <> 'budget_exhausted'
    group by r.topic_key
  ), ranked as (
    select t.*, row_number() over (
      partition by t.favorite
      order by case when t.favorite then p.last_run end nulls first,
               t.priority desc, t.entity_type, t.entity_id
    ) as position
    from topics t
    left join previous p on p.topic_key = t.topic_key
    where (t.entity_type = 'team' and exists (
        select 1 from public.football_teams e where e.id = t.entity_id and e.api_football_id is not null))
      or (t.entity_type = 'league' and exists (
        select 1 from public.football_leagues e where e.id = t.entity_id and e.api_football_id is not null))
      or (t.entity_type = 'player' and exists (
        select 1 from public.football_players e where e.id = t.entity_id and e.api_football_id is not null))
  )
  select r.topic_key, r.entity_type, r.entity_id
  from ranked r cross join bounds b
  -- Interleave the two groups, filling unused capacity from either. With a single
  -- mixed slot alternate days; a reserved slot only considers favorites.
  order by r.position,
    case when b.slots = 1 and not p_favorites_only and (b.today - date '2000-01-01') % 2 = 1
      then not r.favorite else r.favorite end desc
  limit (select slots from bounds);
$$;
revoke all on function public.get_news_ingestion_topics_v2(integer, boolean)
  from public, anon, authenticated;
grant execute on function public.get_news_ingestion_topics_v2(integer, boolean) to service_role;

-- These inferred links are used exclusively by news_read_links. Editorial
-- news_entity_links and notification targeting intentionally remain unchanged.
alter table app_private.news_catalog_mentions
  drop constraint news_catalog_mentions_entity_type_check,
  add constraint news_catalog_mentions_entity_type_check
    check (entity_type in ('team', 'player', 'league'));
create index football_news_league_name_idx on public.football_leagues (name)
  where api_football_id is not null;

create or replace function app_private.index_news_mentions(p_ids uuid[])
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
    union all
    select p.id, p.label, 'league', l.id
    from phrases p join public.football_leagues l on l.name = p.label
    where l.api_football_id is not null and p.label like '% %'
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
  -- Do not infer a shorter competition inside another catalog name. Check
  -- candidates before disambiguation so duplicate longer names also block it.
  where (c.kind <> 'league' or not exists (
    select 1 from candidates longer
    where longer.id = c.id and longer.label <> c.label
      and strpos(' ' || longer.label || ' ', ' ' || c.label || ' ') > 0
  ))
  and (c.label like '% %' or (c.kind = 'team' and exists (
    select 1 from public.news_entity_links topic
    join public.football_fixtures f on f.league_id = topic.entity_id
    join public.football_fixture_participants fp on fp.fixture_id = f.id
    where topic.article_id = c.id and topic.entity_type = 'league' and fp.team_id = c.catalog_id
  )));
end;
$$;
revoke all on function app_private.index_news_mentions(uuid[]) from public, anon, authenticated;

-- Thai translations inherit matches through the existing read-only view.
select app_private.index_news_mentions(array(
  select id from public.news_articles where status = 'published' and language = 'en' and expires_at > now()
));
