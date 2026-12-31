-- Omitted settings mean "keep" for an existing follow. Resolve insert defaults
-- separately so a delayed update cannot undo edits made on another device.
create or replace function public.set_match_follow(
  p_user_id uuid,
  p_fixture_id bigint,
  p_active boolean,
  p_notifications_enabled boolean default null,
  p_live_alerts_during_quiet_hours boolean default null
)
returns table (
  fixture_id bigint,
  notifications_enabled boolean,
  live_alerts_during_quiet_hours boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_fixture_id < 1 then raise exception 'Invalid fixture'; end if;
  if p_active then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_user_id::text || ':follows', 7215)
    );
    if not exists (select 1 from public.football_fixtures where id = p_fixture_id) then
      raise no_data_found using message = 'Fixture not found';
    end if;
    if not exists (
      select 1 from public.match_follows existing_follow
      where existing_follow.user_id = p_user_id
        and existing_follow.fixture_id = p_fixture_id
    ) and (
      select count(*) from public.match_follows account_follow
      where account_follow.user_id = p_user_id
    ) >= 200 then
      raise exception using errcode = 'P0001', message = 'Match follow limit reached';
    end if;
    return query
    insert into public.match_follows as saved_follow (
      user_id, fixture_id, notifications_enabled, live_alerts_during_quiet_hours
    ) values (
      p_user_id, p_fixture_id, coalesce(p_notifications_enabled, true),
      coalesce(p_live_alerts_during_quiet_hours, false)
    )
    on conflict on constraint match_follows_pkey do update set
      notifications_enabled = coalesce(p_notifications_enabled, saved_follow.notifications_enabled),
      live_alerts_during_quiet_hours = coalesce(
        p_live_alerts_during_quiet_hours, saved_follow.live_alerts_during_quiet_hours
      )
    returning saved_follow.fixture_id, saved_follow.notifications_enabled,
      saved_follow.live_alerts_during_quiet_hours, saved_follow.created_at,
      saved_follow.updated_at;
  else
    delete from public.match_follows as saved_follow
    where saved_follow.user_id = p_user_id and saved_follow.fixture_id = p_fixture_id;
  end if;
end;
$$;

create or replace function public.set_my_match_follow(
  p_fixture_id bigint,
  p_active boolean,
  p_notifications_enabled boolean default null,
  p_live_alerts_during_quiet_hours boolean default null
)
returns table (
  fixture_id bigint,
  notifications_enabled boolean,
  live_alerts_during_quiet_hours boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select *
  from public.set_match_follow(
    app_private.require_authenticated_user(),
    p_fixture_id,
    p_active,
    p_notifications_enabled,
    p_live_alerts_during_quiet_hours
  );
$$;

revoke all on function public.set_match_follow(uuid, bigint, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.set_match_follow(uuid, bigint, boolean, boolean, boolean)
  to service_role;
revoke all on function public.set_my_match_follow(bigint, boolean, boolean, boolean)
  from public, anon;
grant execute on function public.set_my_match_follow(bigint, boolean, boolean, boolean)
  to authenticated;
notify pgrst, 'reload schema';
