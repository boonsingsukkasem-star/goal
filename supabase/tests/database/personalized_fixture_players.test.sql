begin;

do $test$
begin
  if has_function_privilege('anon', 'public.get_my_fixture_feed(integer)', 'execute')
    or not has_function_privilege('authenticated', 'public.get_my_fixture_feed(integer)', 'execute')
    or (select prosecdef from pg_proc where oid='public.get_my_fixture_feed(integer)'::regprocedure)
  then raise exception 'Unexpected permissions for personalized fixture feed'; end if;
end;
$test$;

set local role authenticated;
do $test$
begin
  begin
    perform * from public.get_my_fixture_feed(20);
    raise exception 'Feed accepted an unauthenticated caller';
  exception when insufficient_privilege then
    if sqlerrm <> 'Authenticated user is required' then raise; end if;
  end;
end;
$test$;

-- A random, unregistered caller cannot see any favorites. No accounts are created.
select set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
do $test$
begin
  if exists(select 1 from public.get_my_fixture_feed(20))
  then raise exception 'Unrelated caller received personalized matches'; end if;
end;
$test$;
rollback;
