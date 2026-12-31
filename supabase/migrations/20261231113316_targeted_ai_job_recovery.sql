-- Find the exact durable handoff, even if the batch dispatcher has a backlog.
-- The existing unique index on (topic, event_key, schema_version) covers the lookup.
create function public.get_due_ai_outbox_event(p_event_key text)
returns table(outbox_id uuid, event_key text, payload jsonb, publish_attempts integer)
language sql stable security invoker set search_path = ''
as $$
  select event.id, event.event_key, event.payload, event.publish_attempts
  from app_private.outbox_events event
  where event.topic = 'ai-analysis' and event.event_key = p_event_key and event.schema_version = 1
    and event.published_at is null and event.available_at <= now();
$$;
revoke all on function public.get_due_ai_outbox_event(text) from public, anon, authenticated;
grant execute on function public.get_due_ai_outbox_event(text) to service_role;
notify pgrst, 'reload schema';
