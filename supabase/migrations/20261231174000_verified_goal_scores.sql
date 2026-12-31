set local lock_timeout = '5s';

-- API-Football gives us the team credited for each goal, including own goals.
-- Resolve only complete timelines. A subsequent score-only sync can invalidate
-- a previously complete event list. Archived rows use provider-supplied results.
create function app_private.refresh_goal_scores(p_fixture_id bigint)
returns void language sql security invoker set search_path = '' as $scores$
  with goals as (
    select e.id, e.fixture_id, e.minute, e.extra_minute, e.sort_order, p.location,
      f.home_score, f.away_score, f.state_code, e.info,
      coalesce(e.type_name in ('Normal Goal','Penalty','Own Goal'),false) and
        coalesce(e.info,'') !~* 'shoot[- ]?out' as in_play
    from public.football_fixture_events e
    join public.football_fixtures f on f.id = e.fixture_id
    left join public.football_fixture_participants p
      on p.fixture_id = e.fixture_id and p.team_id = e.team_id
    where (p_fixture_id is null or e.fixture_id = p_fixture_id)
      and f.api_football_id is not null and e.event_key is not null and e.type_code = 'GOAL' and e.type_name is distinct from 'Missed Penalty'
  ), scored as (
    select id, fixture_id, in_play,
      count(*) filter (where in_play and location = 'home') over running as home,
      count(*) filter (where in_play and location = 'away') over running as away,
      count(*) filter (where in_play and location = 'home') over game = home_score
        and count(*) filter (where in_play and location = 'away') over game = away_score
        and bool_and(not in_play or (location is not null and minute is not null)) over game
        and bool_and(in_play or coalesce(info,'') ~* 'shoot[- ]?out') over game
        and state_code in ('1H','HT','2H','ET','BT','P','LIVE','FT','AET','PEN') as verified
    from goals
    window game as (partition by fixture_id),
      running as (game order by minute, coalesce(extra_minute,0), sort_order, id rows unbounded preceding)
  ), resolved as (
    select id as event_id, case when verified and in_play then home::text || '-' || away::text end as score
    from scored
  )
  update public.football_fixture_events e set result = r.score
  from resolved r where e.id = r.event_id and e.result is distinct from r.score;
$scores$;
revoke all on function app_private.refresh_goal_scores(bigint) from public, anon, authenticated;

-- Change only the successful return path under the existing provider lock.
-- A stale payload still returns before it can change anything.
do $migration$
declare
  definition text := pg_get_functiondef('public.ingest_api_football_fixture(jsonb,timestamptz)'::regprocedure);
  anchor text := E'\n return v_id;\n';
begin
  if array_length(string_to_array(definition, anchor),1) <> 2 then
    raise exception 'Unexpected fixture ingest return path';
  end if;
  execute replace(definition,anchor,$hook$
 if v_status ? 'events' or exists (
   select 1 from public.football_fixture_events
   where fixture_id=v_id and type_code='GOAL' and event_key is not null
 ) then
   perform app_private.refresh_goal_scores(v_id);
 end if;
 return v_id;
$hook$);
end
$migration$;

-- Correct pre-hardening misses. The ingest upsert preserves the original code.
update public.football_fixture_events e set type_code='MISSED_PENALTY', result=null
from public.football_fixtures f where f.id=e.fixture_id and f.api_football_id is not null
  and e.event_key is not null and e.type_code='GOAL' and e.type_name='Missed Penalty';
select app_private.refresh_goal_scores(null);

-- Same live window as Community. A stale flag must never bypass quiet hours.
create function app_private.notification_live_now(f public.football_fixtures)
returns boolean language sql stable security invoker set search_path = '' as $live$
  select coalesce(f.is_live and f.starts_at between now() - interval '6 hours' and now()
    and f.provider_last_processed_at >= now() - interval '10 minutes', false);
$live$;
revoke all on function app_private.notification_live_now(public.football_fixtures) from public, anon, authenticated;

-- AI and changes to quiet hours must use the same decision as initial staging.
do $migration$
declare
  routine regprocedure;
  definition text;
begin
  foreach routine in array array[
    'public.stage_ai_context_notifications(bigint,uuid,text,numeric,uuid[])'::regprocedure,
    'public.reschedule_user_notifications(uuid)'::regprocedure
  ] loop
    definition := pg_get_functiondef(routine);
    if array_length(string_to_array(definition,'fixture.is_live)'),1) <> 2 then
      raise exception 'Unexpected live condition in %',routine;
    end if;
    execute replace(definition,'fixture.is_live)','app_private.notification_live_now(fixture))');
  end loop;
end
$migration$;

CREATE OR REPLACE FUNCTION public.notification_fixture_schedule(p_fixture_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(fixture_id bigint, starts_at timestamp with time zone, state_code text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          and (app_private.notification_live_now(fixture) or fixture.state_code in ('FT','AET','PEN')))
    )
  order by fixture.starts_at, fixture.id;
$function$;

-- Preserve the existing follow, per-category preferences, quiet hours,
-- per-user deduplication, kickoff window and transactional outbox.
create or replace function public.stage_fixture_notifications(p_fixture_id bigint, p_user_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $function$
declare
  inserted_count integer := 0;
  row_count_value integer;
begin
  -- A delayed queue message may find a fixture still marked live hours later.
  if exists (
    select 1 from public.football_fixtures f
    where f.id=p_fixture_id and f.api_football_id is not null
      and ((f.is_live and not app_private.notification_live_now(f))
        or (f.state_code in ('FT','AET','PEN') and f.starts_at < now() - interval '6 hours'))
  ) then return 0; end if;

  insert into public.notifications (
    user_id, category, fixture_id, title, body, data, dedup_key, scheduled_for
  )
  with candidates as (
    select follow.user_id, fixture.id as fixture_id, fixture.name, event.id as event_id,
      event.player_name, event.type_name, event.minute, event.extra_minute, event.result,
      case when profile.locale ilike 'en%' then 'en' else 'th' end as lang,
      case
        when upper(event.type_code) like '%GOAL%' and exists (
          select 1 from public.notifications previous
          where previous.user_id = follow.user_id and previous.fixture_id = fixture.id
            and previous.category in ('goal','score_correction')
            and previous.data ->> 'eventId' = event.id::text
            and previous.data ->> 'result' <> event.result
        ) then 'score_correction'
        when upper(event.type_code) like '%GOAL%' then 'goal'
        when upper(event.type_code) like '%RED%' then 'red_card'
        when upper(event.type_code) like '%YELLOW%' then 'yellow_card'
        else 'substitution'
      end as category,
      app_private.notification_scheduled_for(preference, follow, app_private.notification_live_now(fixture)) as scheduled_for
    from public.match_follows follow
    join public.notification_preferences preference on preference.user_id = follow.user_id
    left join public.profiles profile on profile.user_id = follow.user_id
    join public.football_fixtures fixture on fixture.id = follow.fixture_id
    join public.football_fixture_events event on event.fixture_id = fixture.id
    where follow.fixture_id = p_fixture_id and follow.notifications_enabled
      and (p_user_ids is null or follow.user_id = any(p_user_ids))
      and (
        (upper(coalesce(event.type_code, '')) like '%GOAL%' and preference.goal
          and event.type_name is distinct from 'Missed Penalty'
          and coalesce(event.info,'') !~* 'shoot[- ]?out'
          -- Partial event lists can lose or gain a verified result. Changing
          -- completeness alone is neither a new goal nor a correction.
          and not exists (
            select 1 from public.notifications prior
            where prior.user_id = follow.user_id and prior.fixture_id = fixture.id
              and prior.category in ('goal','score_correction')
              and prior.data ->> 'eventId' = event.id::text
              and (event.result is null or prior.data ->> 'result' is null)
          ))
        or (upper(coalesce(event.type_code, '')) like '%RED%' and preference.red_card)
        or (upper(coalesce(event.type_code, '')) like '%YELLOW%' and preference.yellow_card)
        or (upper(coalesce(event.type_code, '')) like '%SUBSTITUTION%' and preference.substitution)
      )
  )
  select user_id, category, fixture_id,
    left(case category
      when 'score_correction' then case when lang='en' then 'Score correction' else 'แก้ไขสกอร์' end
      when 'goal' then 'GOAL'
      when 'red_card' then case when lang='en' then 'Red card' else 'ใบแดง' end
      when 'yellow_card' then case when lang='en' then 'Yellow card' else 'ใบเหลือง' end
      else case when lang='en' then 'Substitution' else 'เปลี่ยนตัว' end
    end || ' · ' || name, 120),
    left(concat_ws(' ', coalesce(nullif(player_name,''), nullif(type_name,''), 'Match update'),
      case when minute is not null then minute::text ||
        case when extra_minute > 0 then '+' || extra_minute::text else '' end || '''' end,
      result), 500),
    jsonb_build_object('fixtureId',fixture_id,'eventId',event_id,'result',result,'language',lang),
    'fixture:' || fixture_id::text || ':event:' || event_id::text ||
      case when category in ('goal','score_correction') then ':result:' || coalesce(result,'unknown') else '' end,
    scheduled_for
  from candidates
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics row_count_value = row_count;
  inserted_count := inserted_count + row_count_value;

  insert into public.notifications (
    user_id, category, fixture_id, title, body, data, dedup_key, scheduled_for
  )
  select follow.user_id,
    case when upper(coalesce(fixture.state_code, '')) = 'HT' then 'halftime' else 'fulltime' end,
    fixture.id,
    left(case when fixture.state_code = 'HT'
      then case when profile.locale ilike 'en%' then 'Half-time' else 'พักครึ่ง' end
      else case when profile.locale ilike 'en%' then 'Full-time' else 'จบเกม' end
    end || ' · ' || fixture.name, 120),
    fixture.home_score::text || ' - ' || fixture.away_score::text ||
      case when fixture.state_code = 'PEN' then coalesce((
        select case when profile.locale ilike 'en%' then ' (pens ' else ' (จุดโทษ ' end || h.goals::text || ' - ' || a.goals::text || ')'
        from public.football_fixture_scores h
        join public.football_fixture_scores a on a.fixture_id=h.fixture_id and a.description=h.description
        where h.fixture_id=fixture.id and h.description='PENALTY'
          and h.location='home' and a.location='away'
          and h.goals <> a.goals
        limit 1
      ), case when profile.locale ilike 'en%' then ' (after penalties)' else ' (จบหลังดวลจุดโทษ)' end) else '' end,
    jsonb_build_object('fixtureId', fixture.id, 'language', case when profile.locale ilike 'en%' then 'en' else 'th' end),
    'fixture:' || fixture.id::text || ':state:' || upper(fixture.state_code),
    app_private.notification_scheduled_for(preference, follow, app_private.notification_live_now(fixture))
  from public.match_follows follow
  join public.notification_preferences preference on preference.user_id = follow.user_id
  left join public.profiles profile on profile.user_id = follow.user_id
  join public.football_fixtures fixture on fixture.id = follow.fixture_id
  where follow.fixture_id = p_fixture_id and follow.notifications_enabled
    and (p_user_ids is null or follow.user_id = any(p_user_ids))
    and preference.halftime_fulltime
    and fixture.home_score is not null and fixture.away_score is not null
    and upper(coalesce(fixture.state_code, '')) in ('HT', 'FT', 'AET', 'PEN')
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics row_count_value = row_count;
  inserted_count := inserted_count + row_count_value;

  insert into public.notifications (
    user_id, category, fixture_id, title, body, data, dedup_key, scheduled_for
  )
  select follow.user_id, 'lineup', fixture.id,
    case when profile.locale ilike 'en%' then 'Lineups available' else 'รายชื่อผู้เล่นพร้อมแล้ว' end, left(fixture.name,500),
    jsonb_build_object('fixtureId', fixture.id, 'language', case when profile.locale ilike 'en%' then 'en' else 'th' end),
    'fixture:' || fixture.id::text || ':lineup',
    app_private.notification_scheduled_for(preference, follow, app_private.notification_live_now(fixture))
  from public.match_follows follow
  join public.notification_preferences preference on preference.user_id = follow.user_id
  left join public.profiles profile on profile.user_id = follow.user_id
  join public.football_fixtures fixture on fixture.id = follow.fixture_id
  where follow.fixture_id = p_fixture_id and follow.notifications_enabled and preference.lineup
    and fixture.state_code not in ('FT','AET','PEN','CANC','ABD','AWD','WO')
    and (p_user_ids is null or follow.user_id = any(p_user_ids))
    and exists (
      select 1 from public.football_fixture_lineups lineup
      where lineup.fixture_id = fixture.id
    )
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics row_count_value = row_count;
  inserted_count := inserted_count + row_count_value;

  insert into public.notifications (
    user_id, category, fixture_id, title, body, data, dedup_key, scheduled_for
  )
  select follow.user_id, 'kickoff_reminder', fixture.id,
    case when fixture.starts_at >= now() + interval '14 minutes'
      then case when profile.locale ilike 'en%' then 'Kickoff in 15 minutes' else 'อีก 15 นาทีเริ่มแข่ง' end
      else case when profile.locale ilike 'en%' then 'Kickoff soon' else 'ใกล้เริ่มแข่งแล้ว' end
    end, left(fixture.name,500),
    jsonb_build_object('fixtureId', fixture.id, 'kickoffAt', fixture.starts_at,
      'language', case when profile.locale ilike 'en%' then 'en' else 'th' end),
    'fixture:' || fixture.id::text || ':kickoff-reminder:' || extract(epoch from fixture.starts_at)::text,
    app_private.notification_scheduled_for(preference, follow, false)
  from public.match_follows follow
  join public.notification_preferences preference on preference.user_id = follow.user_id
  left join public.profiles profile on profile.user_id = follow.user_id
  join public.football_fixtures fixture on fixture.id = follow.fixture_id
  where follow.fixture_id = p_fixture_id and follow.notifications_enabled
    and preference.kickoff_reminder
    and (p_user_ids is null or follow.user_id = any(p_user_ids))
    and fixture.state_code = 'NS' and not fixture.is_live
    and fixture.starts_at > now() and fixture.starts_at <= now() + interval '15 minutes'
    and app_private.notification_scheduled_for(preference, follow, false) < fixture.starts_at
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics row_count_value = row_count;
  return inserted_count + row_count_value;
end;
$function$;

revoke all on function public.stage_fixture_notifications(bigint,uuid[]) from public, anon, authenticated;
grant execute on function public.stage_fixture_notifications(bigint,uuid[]) to service_role;
