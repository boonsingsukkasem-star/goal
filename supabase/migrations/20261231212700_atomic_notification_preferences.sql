-- Keep the member's RLS policies, column grants and manual-timezone trigger.
-- The RPC takes no owner ID and returns only the caller's preferences.
create function public.update_my_notification_preferences(p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  saved public.notification_preferences;
  rescheduled integer;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if jsonb_typeof(p_patch) is distinct from 'object' or p_patch = '{}'::jsonb then
    raise invalid_parameter_value using message = 'Expected preference changes';
  end if;
  if exists (
    select 1 from jsonb_each(p_patch) as field(key, value)
    where not case
      when key in ('goal','ai_context','allow_live_during_quiet_hours','halftime_fulltime',
        'kickoff_reminder','lineup','news_breaking','quiet_hours_enabled','red_card',
        'substitution','trending_news','yellow_card') then jsonb_typeof(value) = 'boolean'
      when key in ('quiet_hours_start','quiet_hours_end') then jsonb_typeof(value) = 'string'
        and p_patch->>key ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      when key = 'timezone' then jsonb_typeof(value) = 'string'
        and char_length(p_patch->>key) between 1 and 64
      else false
    end
  ) then raise invalid_parameter_value using message = 'Invalid notification preferences'; end if;

  -- UPDATE OF timezone marks an explicit user choice even if the value is unchanged.
  -- Keep it out of unrelated patches so device registration can still set a default.
  if p_patch ? 'timezone' then
    if not exists(select from pg_catalog.pg_timezone_names
      where lower(name) = lower(p_patch->>'timezone')) then
      raise invalid_parameter_value using message = 'Invalid timezone';
    end if;
    update public.notification_preferences set timezone = p_patch->>'timezone'
      where user_id = owner_id;
  end if;

  update public.notification_preferences as p set
    ai_context = coalesce((p_patch->>'ai_context')::boolean, p.ai_context),
    allow_live_during_quiet_hours = coalesce((p_patch->>'allow_live_during_quiet_hours')::boolean, p.allow_live_during_quiet_hours),
    goal = coalesce((p_patch->>'goal')::boolean, p.goal),
    halftime_fulltime = coalesce((p_patch->>'halftime_fulltime')::boolean, p.halftime_fulltime),
    kickoff_reminder = coalesce((p_patch->>'kickoff_reminder')::boolean, p.kickoff_reminder),
    lineup = coalesce((p_patch->>'lineup')::boolean, p.lineup),
    news_breaking = coalesce((p_patch->>'news_breaking')::boolean, p.news_breaking),
    quiet_hours_enabled = coalesce((p_patch->>'quiet_hours_enabled')::boolean, p.quiet_hours_enabled),
    quiet_hours_start = coalesce((p_patch->>'quiet_hours_start')::time, p.quiet_hours_start),
    quiet_hours_end = coalesce((p_patch->>'quiet_hours_end')::time, p.quiet_hours_end),
    red_card = coalesce((p_patch->>'red_card')::boolean, p.red_card),
    substitution = coalesce((p_patch->>'substitution')::boolean, p.substitution),
    trending_news = coalesce((p_patch->>'trending_news')::boolean, p.trending_news),
    yellow_card = coalesce((p_patch->>'yellow_card')::boolean, p.yellow_card)
  where p.user_id = owner_id
  returning p.* into strict saved;

  rescheduled := public.reschedule_my_notifications();
  return jsonb_build_object('preferences', to_jsonb(saved), 'rescheduled', rescheduled);
end;
$$;
revoke all on function public.update_my_notification_preferences(jsonb) from public, anon;
grant execute on function public.update_my_notification_preferences(jsonb) to authenticated;
notify pgrst, 'reload schema';
