-- Apply the same visibility cutoff as GET /news even between retention runs.
-- Lock just this article until the open is recorded so retractions cannot race it.
set local lock_timeout = '3s';

create or replace function public.record_news_engagement(p_user_id uuid, p_article_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':news-engagement', 7215)
  );
  if not exists (
    select 1 from public.news_articles article
    where article.id = p_article_id and article.status = 'published'
      and article.expires_at > now()
    for share
  ) then
    raise no_data_found using message = 'News article not found';
  end if;
  if not exists (
    select 1 from public.news_engagements engagement
    where engagement.user_id = p_user_id and engagement.article_id = p_article_id
  ) and (
    select count(*) from public.news_engagements engagement
    where engagement.user_id = p_user_id
      and engagement.created_at >= date_trunc('day', now(), 'UTC')
  ) >= 50 then
    raise exception using errcode = 'P0001', message = 'Daily news engagement limit reached';
  end if;
  insert into public.news_engagements (user_id, article_id)
  values (p_user_id, p_article_id) on conflict do nothing;
  return true;
end;
$$;
