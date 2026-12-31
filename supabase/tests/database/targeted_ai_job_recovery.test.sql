begin;
set local role service_role;
do $test$
declare
  requested text := 'ai-analysis:' || gen_random_uuid()::text || ':' || gen_random_uuid()::text || ':v1';
  event_id uuid;
begin
  if has_function_privilege('anon','public.get_due_ai_outbox_event(text)','execute')
    or has_function_privilege('authenticated','public.get_due_ai_outbox_event(text)','execute') then
    raise exception 'Clients have direct access to the AI queue';
  end if;
  insert into app_private.outbox_events(topic,event_key,schema_version,payload,created_at)
    select 'ai-analysis',requested || '-' || i,1,'{}', now() - interval '1 minute'
    from generate_series(1,101) i;
  insert into app_private.outbox_events(topic,event_key,schema_version,payload)
    values ('ai-analysis',requested,1,'{}') returning id into event_id;
  if exists(select from public.get_pending_ai_outbox(100) where outbox_id = event_id)
    then raise exception 'The test event should be beyond the first page'; end if;
  if not exists(select from public.get_due_ai_outbox_event(requested) where outbox_id=event_id)
    then raise exception 'Targeted recovery missed a queued event'; end if;
  update app_private.outbox_events set available_at=now()+interval '1 minute' where id=event_id;
  if exists(select from public.get_due_ai_outbox_event(requested))
    then raise exception 'Recovery skipped publish backoff'; end if;
  update app_private.outbox_events set available_at=now(),published_at=now() where id=event_id;
  if exists(select from public.get_due_ai_outbox_event(requested))
    then raise exception 'Recovery returned an acknowledged event'; end if;
  insert into app_private.outbox_events(topic,event_key,schema_version,payload)
    values('notifications',requested,1,'{}');
  if exists(select from public.get_due_ai_outbox_event(requested))
    then raise exception 'Recovery returned an unrelated topic'; end if;
end;
$test$;
reset role;
rollback;
