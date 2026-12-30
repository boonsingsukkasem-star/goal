-- A daily cron repairs missing schedules. Delivery is driven by delayed queue
-- messages, and every wake-up rechecks the database before contacting Expo.
create function public.notification_fixture_schedule(p_fixture_id bigint default null)
returns table(fixture_id bigint, starts_at timestamptz, state_code text)
language sql stable security definer set search_path = ''
as $$
  select fixture.id, fixture.starts_at, fixture.state_code::text
  from public.football_fixtures fixture
  where (p_fixture_id is null or fixture.id = p_fixture_id)
    and exists (
      select 1 from public.match_follows follow
      where follow.fixture_id = fixture.id and follow.notifications_enabled
    )
    and (
      (fixture.state_code = 'NS' and not fixture.is_live
       and fixture.starts_at > now() and fixture.starts_at <= now() + interval '48 hours')
      or (p_fixture_id is null and fixture.starts_at between now() - interval '6 hours' and now()
          and (fixture.is_live or fixture.state_code in ('HT','FT','AET','PEN')))
    )
  order by fixture.starts_at, fixture.id;
$$;
revoke all on function public.notification_fixture_schedule(bigint) from public, anon, authenticated;
grant execute on function public.notification_fixture_schedule(bigint) to service_role;

create function public.next_notification_dispatch_at()
returns timestamptz language sql stable security definer set search_path = ''
as $$
  select min(event.available_at)
  from app_private.outbox_events event
  where event.topic = 'notifications' and event.published_at is null;
$$;
revoke all on function public.next_notification_dispatch_at() from public, anon, authenticated;
grant execute on function public.next_notification_dispatch_at() to service_role;

-- Retain the deployed goal/card/lineup staging logic. Replace only the
-- reminder insert and refuse to migrate if the old section no longer matches.
do $migration$
declare
  definition text := pg_get_functiondef('public.stage_fixture_notifications(bigint,uuid[])'::regprocedure);
  reminder_start text := 'select follow.user_id, ''kickoff_reminder'', fixture.id,';
  reminder_end text := 'return inserted_count + row_count_value;';
  start_at integer := strpos(definition, reminder_start);
  end_at integer := strpos(definition, reminder_end);
begin
  if start_at = 0 or end_at < start_at or
     strpos(substring(definition from start_at for end_at - start_at), '14 minutes') = 0 then
    raise exception 'Unexpected kickoff reminder definition';
  end if;
  execute left(definition, start_at-1) || $replacement$select follow.user_id, 'kickoff_reminder', fixture.id,
    case when fixture.starts_at >= now() + interval '14 minutes' then 'อีก 15 นาทีเริ่มแข่ง'
      else 'ใกล้เริ่มแข่งแล้ว' end, fixture.name,
    jsonb_build_object('fixtureId', fixture.id, 'kickoffAt', fixture.starts_at),
    'fixture:' || fixture.id::text || ':kickoff-reminder:' || extract(epoch from fixture.starts_at)::text,
    app_private.notification_scheduled_for(preference, follow, false)
  from public.match_follows follow
  join public.notification_preferences preference on preference.user_id = follow.user_id
  join public.football_fixtures fixture on fixture.id = follow.fixture_id
  where follow.fixture_id = p_fixture_id and follow.notifications_enabled
    and preference.kickoff_reminder
    and (p_user_ids is null or follow.user_id = any(p_user_ids))
    and fixture.state_code = 'NS' and not fixture.is_live
    and fixture.starts_at > now() and fixture.starts_at <= now() + interval '15 minutes'
    and app_private.notification_scheduled_for(preference, follow, false) < fixture.starts_at
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics row_count_value = row_count;
  $replacement$ || substring(definition from end_at);
end
$migration$;

-- News has no fixture. Include it when a user changes their quiet hours,
-- and use the same scheduling rules as initial delivery.
do $migration$
declare
  definition text := pg_get_functiondef('public.reschedule_user_notifications(uuid)'::regprocedure);
  original text := 'app_private.notification_scheduled_for(preference, follow, fixture.is_live) as available_at';
begin
  if strpos(definition, original) = 0 or strpos(definition, 'join public.match_follows follow') = 0
    or strpos(definition, 'join public.football_fixtures fixture') = 0 then
    raise exception 'Unexpected notification rescheduling definition';
  end if;
  definition := replace(definition, original, $schedule$case
        when notification.fixture_id is null then app_private.news_notification_scheduled_for(preference)
        else app_private.notification_scheduled_for(preference, follow,
          notification.category <> 'kickoff_reminder' and fixture.is_live)
      end as available_at$schedule$);
  definition := replace(definition, 'join public.match_follows follow', 'left join public.match_follows follow');
  definition := replace(definition, 'join public.football_fixtures fixture', 'left join public.football_fixtures fixture');
  execute definition;
end
$migration$;

-- A worker can beat the publisher's acknowledgement. A due generation
-- already committed to the outbox is safe to claim even while pending.
create or replace function public.claim_notification(p_notification_id uuid, p_generation_id uuid)
returns table(notification_id uuid, user_id uuid, category text, fixture_id bigint, title text, body text, data jsonb)
language sql security definer set search_path = ''
as $$
  with candidate as (
    select n.id, n.expires_at <= now() or (
      n.category = 'kickoff_reminder' and not exists (
        select 1 from public.football_fixtures f
        where f.id = n.fixture_id and f.state_code = 'NS' and not f.is_live
          and f.starts_at > now() and f.starts_at <= now() + interval '15 minutes'
          and f.starts_at = (n.data->>'kickoffAt')::timestamptz
      )
    ) as obsolete
    from public.notifications n
    where n.id = p_notification_id and n.generation_id = p_generation_id
      and n.scheduled_for <= now()
      and (n.status in ('queued','failed')
        or (n.status = 'pending' and exists (
          select 1 from app_private.outbox_events e
          where e.topic='notifications' and e.published_at is null and e.available_at <= now()
            and e.payload->>'notificationId' = n.id::text
            and e.payload->>'generationId' = n.generation_id::text
        ))
        or (n.status = 'sending' and n.updated_at < now() - interval '2 minutes'))
    for update
  ), claimed as (
    update public.notifications n set
      status = case when c.obsolete then 'suppressed' else 'sending' end,
      attempts = n.attempts + case when c.obsolete then 0 else 1 end,
      error_code = case when c.obsolete then 'OBSOLETE' end
    from candidate c where n.id = c.id
    returning n.id, n.user_id, n.category, n.fixture_id, n.title, n.body, n.data, n.status
  )
  select c.id, c.user_id, c.category, c.fixture_id, c.title, c.body, c.data
  from claimed c where c.status = 'sending';
$$;
notify pgrst, 'reload schema';
