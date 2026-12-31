-- Deliver only a completed result for the claimed fixture. Resolve the language
-- from the persisted analysis, including jobs queued before this deployment.
set local lock_timeout = '5s';
create or replace function public.stage_ai_context_notifications(
  p_fixture_id bigint, p_analysis_id uuid, p_body text, p_confidence numeric,
  p_user_ids uuid[] default null
) returns integer language plpgsql security definer set search_path = ''
as $$
declare
  inserted_count integer;
begin
  if p_confidence is null or p_confidence < 0.75 or nullif(trim(p_body), '') is null then
    return 0;
  end if;
  insert into public.notifications (
    user_id, category, fixture_id, title, body, data, dedup_key, scheduled_for
  )
  select follow.user_id, 'ai_context', fixture.id,
    'AI Match Context · ' || fixture.name, left(trim(p_body), 500),
    jsonb_build_object('fixtureId', fixture.id, 'analysisId', analysis.id, 'language', analysis.language),
    'fixture:' || fixture.id::text || ':ai-context:' || p_analysis_id::text,
    app_private.notification_scheduled_for(preference, follow, fixture.is_live)
  from public.match_follows follow
  join public.notification_preferences preference on preference.user_id = follow.user_id
  join public.football_fixtures fixture on fixture.id = follow.fixture_id
  join public.ai_match_analyses analysis on analysis.fixture_id = fixture.id
    and analysis.id = p_analysis_id and analysis.status = 'completed'
    and analysis.expires_at > now()
    and left(trim(analysis.result #>> '{summary,short}'), 500) = left(trim(p_body), 500)
  where follow.fixture_id = p_fixture_id and follow.notifications_enabled and preference.ai_context
    and (p_user_ids is null or follow.user_id = any(p_user_ids))
    and not exists (
      select 1 from public.notifications recent
      where recent.user_id = follow.user_id and recent.fixture_id = p_fixture_id
        and recent.category = 'ai_context'
        and recent.created_at >= timezone('utc', now()) - interval '15 minutes'
    )
    and (
      select count(*) from public.notifications per_match
      where per_match.user_id = follow.user_id and per_match.fixture_id = p_fixture_id
        and per_match.category = 'ai_context'
    ) < 3
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;
revoke all on function public.stage_ai_context_notifications(bigint,uuid,text,numeric,uuid[])
  from public,anon,authenticated;
grant execute on function public.stage_ai_context_notifications(bigint,uuid,text,numeric,uuid[])
  to service_role;
