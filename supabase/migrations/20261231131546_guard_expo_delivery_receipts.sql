-- A token can move to another account, or be refreshed, while Expo processes a push.
-- Keep the exact registration version. Older tickets have no such evidence.
alter table public.notification_deliveries add column device_last_seen_at timestamptz;

create index notification_deliveries_pending_ticket_idx
  on public.notification_deliveries(expo_ticket_id)
  where expo_ticket_id is not null and receipt_checked_at is null;

create function app_private.invalidate_rejected_push_registration()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  update public.push_devices d
  set enabled=false, invalidated_at=now()
  from public.notifications n
  where n.id=new.notification_id and d.id=new.device_id and d.user_id=n.user_id
    and d.enabled and d.invalidated_at is null and d.last_seen_at=new.device_last_seen_at;
  return new;
end;
$$;
revoke all on function app_private.invalidate_rejected_push_registration()
  from public, anon, authenticated;

create trigger invalidate_rejected_push_registration
after insert or update of ticket_status, receipt_status on public.notification_deliveries
for each row when (
  new.error_code='DeviceNotRegistered'
  and (new.ticket_status='error' or new.receipt_status='error')
  and new.device_last_seen_at is not null
)
execute function app_private.invalidate_rejected_push_registration();

-- An interrupted POST may have committed even though the app never got the
-- device ID. Cancel by a random attempt ID, never by an Expo token in a URL.
alter table public.push_devices add column registration_id uuid;
create unique index push_devices_owner_registration_idx
  on public.push_devices(user_id,registration_id) where registration_id is not null;

-- The legacy registration RPC still works. Every refresh supersedes any
-- previous attempt, including a refresh made by a build without attempt IDs.
create function app_private.clear_previous_push_attempt()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.registration_id := null;
  return new;
end;
$$;
revoke all on function app_private.clear_previous_push_attempt() from public, anon, authenticated;
create trigger clear_previous_push_attempt before update of last_seen_at, user_id on public.push_devices
for each row execute function app_private.clear_previous_push_attempt();

create table app_private.cancelled_push_registrations (
  user_id uuid not null references auth.users(id) on delete cascade,
  registration_id uuid not null,
  cancelled_at timestamptz not null default now(),
  primary key (user_id,registration_id)
);
alter table app_private.cancelled_push_registrations enable row level security;
revoke all on app_private.cancelled_push_registrations from public, anon, authenticated;
create index cancelled_push_registrations_expiry_idx
  on app_private.cancelled_push_registrations(cancelled_at);

create function public.register_my_push_device_attempt(
  p_registration_id uuid, p_expo_push_token text, p_platform text, p_timezone text
)
returns table (device_id uuid, device_platform text, device_enabled boolean, device_last_seen_at timestamptz,
  wake_dispatcher boolean)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := app_private.require_authenticated_user();
  saved uuid;
  previous_due timestamptz;
  next_due timestamptz;
begin
  -- Serialize with both cancellation and the existing per-user registration lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text,7215));
  if p_registration_id is null or exists (
    select from app_private.cancelled_push_registrations c
    where c.user_id=caller and c.registration_id=p_registration_id
  ) then return; end if;
  select min(n.scheduled_for) into previous_due from public.notifications n
    where n.user_id=caller and n.status in ('pending','queued');
  select r.device_id into saved
    from public.register_push_device(caller,p_expo_push_token,p_platform,p_timezone) r;
  select min(n.scheduled_for) into next_due from public.notifications n
    where n.user_id=caller and n.status='pending';
  return query
    update public.push_devices d set registration_id=p_registration_id
    where d.id=saved and d.user_id=caller
    returning d.id,d.platform,d.enabled,d.last_seen_at,
      next_due is not null and (previous_due is null or next_due < previous_due or next_due <= now());
end;
$$;

create function public.cancel_my_push_registration(p_registration_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := app_private.require_authenticated_user();
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text,7215));
  -- Keep a short tombstone even if the original request hasn't arrived yet.
  delete from app_private.cancelled_push_registrations where cancelled_at < now()-interval '24 hours';
  insert into app_private.cancelled_push_registrations(user_id,registration_id)
    values(caller,p_registration_id)
    on conflict(user_id,registration_id) do update set cancelled_at=now();
  update public.push_devices d set enabled=false, invalidated_at=now()
  where d.user_id=caller and d.registration_id=p_registration_id and d.enabled;
  return true;
end;
$$;
revoke all on function public.register_my_push_device_attempt(uuid,text,text,text)
  from public, anon, authenticated;
revoke all on function public.cancel_my_push_registration(uuid) from public, anon, authenticated;
grant execute on function public.register_my_push_device_attempt(uuid,text,text,text) to authenticated;
grant execute on function public.cancel_my_push_registration(uuid) to authenticated;

notify pgrst, 'reload schema';
