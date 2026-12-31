-- Authenticated owners can make exactly one change to their own inbox row.
-- The database stamps the time even for direct PostgREST writes.
set local lock_timeout = '5s';
grant update (read_at) on public.notifications to authenticated;
create policy notifications_read_once on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and read_at is null)
  with check (user_id = (select auth.uid()) and read_at is not null);

create function app_private.stamp_notification_read()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.read_at := now();
  return new;
end;
$$;
revoke all on function app_private.stamp_notification_read() from public, anon, authenticated;
create trigger notifications_stamp_read before update of read_at on public.notifications
for each row when (current_user = 'authenticated') execute function app_private.stamp_notification_read();

create function public.mark_my_notification_read(p_notification_id uuid)
returns timestamptz language plpgsql security invoker set search_path = ''
as $$
declare
  result timestamptz;
  owner_id uuid := auth.uid();
begin
  if owner_id is null then raise insufficient_privilege; end if;
  update public.notifications set read_at = now()
  where id = p_notification_id and user_id = owner_id and read_at is null
  returning read_at into result;
  if not found then
    select read_at into result from public.notifications
    where id = p_notification_id and user_id = owner_id;
  end if;
  return result;
end;
$$;
revoke all on function public.mark_my_notification_read(uuid) from public, anon;
grant execute on function public.mark_my_notification_read(uuid) to authenticated;

-- Follow the device zone by default. An explicit user edit takes precedence over
-- later token refreshes or registrations from a device in another timezone.
alter table public.notification_preferences add column timezone_is_manual boolean not null default false;

create function app_private.remember_notification_timezone()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.timezone_is_manual := true;
  return new;
end;
$$;
revoke all on function app_private.remember_notification_timezone() from public, anon, authenticated;
create trigger notification_preferences_manual_timezone before update of timezone on public.notification_preferences
for each row when (current_user = 'authenticated') execute function app_private.remember_notification_timezone();

do $migration$
declare
  definition text := pg_get_functiondef('public.register_push_device(uuid,text,text,text)'::regprocedure);
  anchor text := 'where preference.user_id = p_user_id and preference.timezone <> p_timezone;';
begin
  if position(anchor in definition) = 0 then raise exception 'Unexpected register_push_device definition'; end if;
  execute replace(definition, anchor,
    'where preference.user_id = p_user_id and not preference.timezone_is_manual and preference.timezone <> p_timezone;');
end;
$migration$;
notify pgrst, 'reload schema';
