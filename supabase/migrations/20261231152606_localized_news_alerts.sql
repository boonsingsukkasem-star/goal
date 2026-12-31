-- A bilingual digest queues both editions. Use the same eligibility and story
-- identity in both fanouts, including retries and jobs from an earlier deploy.
set local lock_timeout = '5s';

create function app_private.news_alert_category(
  breaking boolean, importance integer, sources integer, wants_breaking boolean, wants_trending boolean
) returns text language sql immutable security invoker set search_path = '' as $$
  select case
    when wants_breaking and breaking and importance >= 85 then 'breaking_news'
    when wants_trending and importance >= 90 and sources >= 3 then 'trending_news'
  end;
$$;

-- The source fingerprint contains the language. Compare the actual citation
-- sets, including counts, before treating two editions as the same story.
create function app_private.news_alert_translation(p_id uuid)
returns uuid language sql stable security invoker set search_path = '' as $$
  select case when count(*) = 1 then (array_agg(b.id))[1] end
  from public.news_articles a
  join public.news_articles b on b.search_response_id = a.search_response_id
    and b.language <> a.language and b.topic_key = a.topic_key
    and b.category = a.category and b.primary_url = a.primary_url
    and b.source_count = a.source_count
  where a.id = p_id and b.status = 'published' and b.expires_at > now()
    and a.status = 'published' and a.expires_at > now() and btrim(a.search_response_id) <> ''
    and (select count(*) from public.news_sources s where s.article_id = a.id) = a.source_count
    and (select array_agg(s.url order by s.url) from public.news_sources s where s.article_id = a.id)
      = (select array_agg(s.url order by s.url) from public.news_sources s where s.article_id = b.id);
$$;

create or replace function public.get_news_notification_user_ids(
  p_article_id uuid, p_after_user_id uuid default null, p_limit integer default 251
) returns table(user_id uuid) language sql stable security invoker set search_path = '' as $$
  select distinct f.user_id
  from public.news_articles a
  join public.news_entity_links l on l.article_id = a.id
  join public.user_favorites f on f.entity_type = l.entity_type and f.entity_id = l.entity_id
  join public.notification_preferences p on p.user_id = f.user_id
  where a.id = p_article_id and a.status = 'published' and a.expires_at > now()
    and (p_after_user_id is null or f.user_id > p_after_user_id)
    and app_private.news_alert_category(a.is_breaking, a.importance, a.source_count,
      p.news_breaking, p.trending_news) is not null
  order by f.user_id limit least(greatest(p_limit, 1), 251);
$$;

create or replace function public.stage_news_notifications(p_article_id uuid, p_user_ids uuid[])
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  alternate uuid;
  inserted_count integer;
begin
  if coalesce(cardinality(p_user_ids), 0) = 0 then return 0; end if;
  -- Serialize the per-user cap across concurrent stories. Take locks in a
  -- deterministic order and recount in the next statement's fresh snapshot.
  perform 1 from public.notification_preferences p where p.user_id = any(p_user_ids)
    order by p.user_id for no key update;
  alternate := app_private.news_alert_translation(p_article_id);

  with eligible as (
    select distinct on (p.user_id) p.user_id, a.id, a.language, a.headline,
      app_private.news_alert_category(a.is_breaking, a.importance, a.source_count,
        p.news_breaking, p.trending_news) as kind
    from public.news_articles a
    join public.news_entity_links l on l.article_id = a.id
    join public.user_favorites f on f.entity_type = l.entity_type and f.entity_id = l.entity_id
    join public.notification_preferences p on p.user_id = f.user_id
    left join public.profiles profile on profile.user_id = f.user_id
    where a.id in (p_article_id, alternate) and a.status = 'published' and a.expires_at > now()
      and p.user_id = any(p_user_ids)
      and app_private.news_alert_category(a.is_breaking, a.importance, a.source_count,
        p.news_breaking, p.trending_news) is not null
    order by p.user_id, (a.language = case when profile.locale ilike 'en%' then 'en' else 'th' end) desc, a.id
  )
  insert into public.notifications(user_id, category, title, body, data, dedup_key, scheduled_for)
  select e.user_id, e.kind,
    case when e.language = 'en' then
      case when e.kind = 'breaking_news' then 'Breaking football news' else 'Trending football news' end
    else
      case when e.kind = 'breaking_news' then 'ข่าวด่วนฟุตบอล' else 'ข่าวฟุตบอลมาแรง' end
    end,
    e.headline, jsonb_build_object('articleId', e.id, 'language', e.language),
    'news:' || e.id::text, app_private.news_notification_scheduled_for(p)
  from eligible e join public.notification_preferences p on p.user_id = e.user_id
  where not exists (
    select 1 from public.notifications existing where existing.user_id = e.user_id
      and existing.dedup_key in ('news:' || p_article_id::text, 'news:' || alternate::text)
  ) and (
    select count(*) from public.notifications recent where recent.user_id = e.user_id
      and recent.category in ('breaking_news', 'trending_news')
      and recent.created_at >= date_trunc('day', now(), 'UTC')
  ) < 2
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

-- Recheck the specific claimed generation after quiet hours. Only explicitly
-- tagged favorites qualify. Never use inferred mentions to send a push.
create function public.can_deliver_news_notification(p_notification_id uuid, p_generation_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.notifications n
    join public.news_articles a on n.dedup_key = 'news:' || a.id::text
      and n.data->>'articleId' = a.id::text
    join public.news_entity_links l on l.article_id = a.id
    join public.user_favorites f on f.user_id = n.user_id
      and f.entity_type = l.entity_type and f.entity_id = l.entity_id
    join public.notification_preferences p on p.user_id = n.user_id
    where n.id = p_notification_id and n.generation_id = p_generation_id
      and n.category in ('breaking_news','trending_news') and n.status = 'sending'
      and n.expires_at > now() and a.status = 'published' and a.expires_at > now()
      and n.category = app_private.news_alert_category(a.is_breaking, a.importance, a.source_count,
        p.news_breaking and n.category = 'breaking_news', p.trending_news and n.category = 'trending_news')
  );
$$;

revoke all on function app_private.news_alert_category(boolean,integer,integer,boolean,boolean),
  app_private.news_alert_translation(uuid), public.get_news_notification_user_ids(uuid,uuid,integer),
  public.stage_news_notifications(uuid,uuid[]), public.can_deliver_news_notification(uuid,uuid)
  from public, anon, authenticated;
grant execute on function app_private.news_alert_category(boolean,integer,integer,boolean,boolean),
  app_private.news_alert_translation(uuid), public.get_news_notification_user_ids(uuid,uuid,integer),
  public.stage_news_notifications(uuid,uuid[]), public.can_deliver_news_notification(uuid,uuid),
  app_private.news_notification_scheduled_for(public.notification_preferences,timestamptz)
  to service_role;
notify pgrst, 'reload schema';
