begin;
do $test$
declare
  d date := (now() at time zone 'UTC')::date;
  days date[];
begin
  if has_function_privilege('anon','public.claim_football_calendar_days(date[],integer)','EXECUTE')
    or has_function_privilege('authenticated','public.record_football_calendar_date(date)','EXECUTE')
    or not has_function_privilege('anon','public.missing_football_calendar_days(date,date)','EXECUTE')
  then raise exception 'calendar privileges'; end if;
  delete from app_private.football_calendar_days where day between d-31 and d+31;
  delete from app_private.football_calendar_claims where requested_on=d;
  perform public.record_football_calendar_date(d-1);
  perform public.record_football_calendar_date(d+1);
  if public.missing_football_calendar_days(d-1,d+1) <> array[d] then raise exception 'gap hidden'; end if;
  perform public.record_football_calendar_date(d);
  if public.missing_football_calendar_days(d-1,d+1) <> '{}' then raise exception 'empty day ignored'; end if;
  insert into app_private.football_calendar_days values (d-2, now()-interval '3 days');
  days := public.claim_football_calendar_days(array[d,d+1,d-32,d-2,d-2,d+3],2);
  if days <> array[d-2,d+3] then raise exception 'claim order or stale final %',days; end if;
  if public.claim_football_calendar_days(days,2) <> '{}' then raise exception 'duplicate'; end if;
  days := public.claim_football_calendar_days(array(select d+i from generate_series(4,24) i),40);
  if cardinality(days) <> 6 or public.claim_football_calendar_days(array[d+30],1) <> '{}' then
    raise exception 'daily cap'; end if;
end;
$test$;
rollback;
