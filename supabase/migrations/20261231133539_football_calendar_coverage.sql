-- The oldest/newest fixture cannot prove an intervening day was ever fetched.
create table app_private.football_calendar_days (
  day date primary key,
  checked_at timestamptz not null
);
create table app_private.football_calendar_claims (
  requested_on date not null,
  day date not null,
  primary key(requested_on,day)
);
revoke all on app_private.football_calendar_days, app_private.football_calendar_claims
  from public, anon, authenticated, service_role;

create or replace function public.record_football_calendar_date(p_date date)
returns void language sql security definer set search_path='' as $$
  insert into app_private.football_calendar_days as c values (p_date,now())
  on conflict(day) do update set checked_at=greatest(c.checked_at,excluded.checked_at);
  update public.football_feed_status set calendar_from=least(calendar_from,p_date),
    calendar_to=greatest(calendar_to,p_date),updated_at=now(),
    calendar_updated_at=case when p_date=(now() at time zone 'UTC')::date
      then greatest(calendar_updated_at,now()) else calendar_updated_at end where id=true;
$$;

-- A pre-match calendar is insufficient once the UTC day has ended.
create function public.missing_football_calendar_days(p_from date,p_to date)
returns date[] language sql stable security definer set search_path='' as $$
  select array(
    select p_from+i from generate_series(0,least(p_to-p_from,62)) i
    left join app_private.football_calendar_days c on c.day=p_from+i
    where c.day is null or (c.day<(now() at time zone 'UTC')::date
      and (c.checked_at at time zone 'UTC')::date<=c.day)
    order by i
  );
$$;

-- Scheduled and visitor-triggered fills share eight extra dates per UTC day.
create function public.claim_football_calendar_days(p_candidates date[],p_limit integer)
returns date[] language plpgsql security definer set search_path='' as $$
declare
  d date := (now() at time zone 'UTC')::date;
  slots integer;
  result date[];
begin
  perform pg_advisory_xact_lock(hashtext('football_calendar_claims'));
  select least(8-count(*),p_limit) into slots
    from app_private.football_calendar_claims where requested_on=d;
  if slots<=0 then return '{}'; end if;
  select array(
    select c.day from unnest(p_candidates) with ordinality as c(day,ord)
    where c.day=any(public.missing_football_calendar_days(d-31,d+31))
      and not exists(select 1 from app_private.football_calendar_claims a
        where a.requested_on=d and a.day=c.day)
    group by c.day order by min(c.ord) limit slots
  ) into result;
  insert into app_private.football_calendar_claims select d,unnest(result);
  return result;
end;
$$;

revoke all on function public.record_football_calendar_date(date),
  public.claim_football_calendar_days(date[],integer),public.missing_football_calendar_days(date,date)
  from public,anon,authenticated;
grant execute on function public.record_football_calendar_date(date),
  public.claim_football_calendar_days(date[],integer) to service_role;
grant execute on function public.missing_football_calendar_days(date,date)
  to anon,authenticated,service_role;
