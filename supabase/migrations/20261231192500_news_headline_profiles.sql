begin;

-- Use only indexed headline mentions. Search topics are not proof a story
-- names a profile. Thai stories use the API's citation-matched English ID.
create function public.get_news_headline_profiles(p_article_id uuid)
returns table(entity_type text, entity_id bigint, name text, country_name text)
language sql stable security invoker set search_path = '' as $$
  with mentions as (
    select m.entity_type, m.entity_id, a.headline,
      case m.entity_type when 'team' then t.name when 'league' then l.name
        when 'player' then p.display_name end::text as label,
      coalesce(t.country_name,l.country_name)::text as country
    from public.news_articles a
    join app_private.news_catalog_mentions m on m.article_id=a.id
    left join public.football_teams t on m.entity_type='team' and t.id=m.entity_id
      and t.api_football_id is not null
    left join public.football_leagues l on m.entity_type='league' and l.id=m.entity_id
      and l.api_football_id is not null
    left join public.football_players p on m.entity_type='player' and p.id=m.entity_id
      and p.api_football_id is not null
    where a.id=p_article_id and a.language='en' and a.status='published' and a.expires_at>now()
  )
  select m.entity_type,m.entity_id,m.label,nullif(trim(m.country),'')
  from mentions m
  where char_length(m.label) between 1 and 160 and strpos(m.headline,m.label)>0
  order by strpos(m.headline,m.label),m.entity_type,m.entity_id
  limit 6;
$$;
revoke all on function public.get_news_headline_profiles(uuid) from public, anon, authenticated;
grant execute on function public.get_news_headline_profiles(uuid) to service_role;

commit;
