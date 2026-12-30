-- Realtime totals signal changes on writes. Votes also expire without a write.
create function public.get_active_fixture_fan_totals(p_fixture_id bigint)
returns table (team_id bigint, supporters integer, updated_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select s.team_id, count(*)::integer, max(s.updated_at)
  from public.fixture_fan_support as s
  where s.fixture_id = p_fixture_id and s.expires_at > now()
  group by s.team_id;
$$;

revoke all on function public.get_active_fixture_fan_totals(bigint) from public, anon, authenticated;
grant execute on function public.get_active_fixture_fan_totals(bigint) to service_role;
notify pgrst, 'reload schema';
