-- Queue creation can precede delivery by hours. Publish only after eligibility checks.
set local lock_timeout = '3s';
alter table public.notifications add column inbox_at timestamptz;

update public.notifications
set inbox_at = coalesce(sent_at, greatest(created_at, scheduled_for))
where status = 'sent'
  or (status = 'suppressed' and error_code in ('NO_DEVICE','PUSH_NOT_CONFIGURED'))
  or (status = 'failed' and error_code = 'EXPO_REJECTED');

create function app_private.stamp_notification_inbox()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if new.status = 'suppressed' and coalesce(new.error_code,'') not in ('NO_DEVICE','PUSH_NOT_CONFIGURED') then
    new.inbox_at := null;
  elsif tg_op = 'UPDATE' and old.inbox_at is not null then
    -- A retry of the same delivery must not move the item across a page boundary.
    new.inbox_at := old.inbox_at;
  elsif new.status = 'sent' then
    new.inbox_at := coalesce(new.sent_at, now());
  elsif new.status = 'suppressed' or (new.status = 'failed' and new.error_code = 'EXPO_REJECTED') then
    new.inbox_at := now();
  else
    new.inbox_at := null;
  end if;
  return new;
end;
$$;
revoke all on function app_private.stamp_notification_inbox() from public, anon, authenticated;
create trigger notifications_stamp_inbox before insert or update of status, error_code
on public.notifications for each row execute function app_private.stamp_notification_inbox();

create index notifications_inbox_idx on public.notifications(user_id, inbox_at desc, id desc)
  where inbox_at is not null;

-- Recheck retractions without granting members access to the source article table.
create function app_private.notification_article_visible(article_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.news_articles a
    where a.id = case when article_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then article_id::uuid end
      and a.status = 'published' and a.expires_at > now()
  );
$$;
revoke all on function app_private.notification_article_visible(text) from public, anon;
grant execute on function app_private.notification_article_visible(text) to authenticated;

-- Intersect both existing owner policies (SELECT and mark-read) before pagination.
create policy notifications_inbox_only on public.notifications as restrictive for all to authenticated
using (
  inbox_at <= now() and expires_at > now()
  and (category not in ('breaking_news','trending_news') or data->>'articleId' is null
    or app_private.notification_article_visible(data->>'articleId'))
);
