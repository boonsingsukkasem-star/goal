-- Both user RPCs already hold the per-key advisory lock and SELECT FOR UPDATE.
-- An identical request has returned 'reused' by this point. Keep a different
-- revision from replacing the original payer, quota date, attempt or snapshot
-- until the worker can commit its result (including any refusal refund).
do $migration$
declare
  item record;
  definition text;
  anchor constant text := 'usage_count := null;';
begin
  for item in select * from (values
    ('public.reserve_ai_match_analysis(bigint,uuid,text,text,integer,timestamptz,jsonb)'::regprocedure,
      'analyze-match', 'timestamptz'),
    ('public.reserve_ai_comparison(uuid,text,bigint,bigint,text,text,integer,jsonb,jsonb)'::regprocedure,
      'compare-entities', 'text')
  ) as funcs(signature,kind,source_type)
  loop
    definition := pg_get_functiondef(item.signature);
    -- Fail closed on a changed function body. Only patch the point between
    -- the existing reuse branch and the first write to the user's quota.
    if array_length(string_to_array(definition,anchor),1) is distinct from 2
      or strpos(definition,'pg_advisory_xact_lock')=0
      or strpos(definition,'for update;')=0
      or strpos(definition,'''reused''::text') not between 1 and strpos(definition,anchor)
      or strpos(definition,'insert into public.ai_daily_usage') <= strpos(definition,anchor) then
      raise exception 'Unexpected AI reservation definition for %', item.signature;
    end if;
    execute replace(definition,anchor,format($guard$
      if existing.status in ('queued','running') then
        if existing.updated_at <= now() - interval '24 hours' then
          perform app_private.recover_ai_handoff(%L,to_jsonb(existing));
        end if;
        -- This is not an accepted reservation. Expose no stale job identity,
        -- source, result status or provisional quota to the caller.
        return query select null::uuid,null::text,null::%s,false,null::integer,'source_busy'::text;
        return;
      end if;
      $guard$,item.kind,item.source_type) || anchor);
  end loop;
end;
$migration$;
