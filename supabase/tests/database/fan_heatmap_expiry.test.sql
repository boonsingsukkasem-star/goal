begin;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  id::text || '@example.invalid', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
from unnest(array['55555555-5555-4555-8555-555555555561',
  '55555555-5555-4555-8555-555555555562']::uuid[]) as u(id);

insert into public.football_leagues (id, name) values (610006001, 'Heatmap League');
insert into public.football_seasons (id, league_id, name) values (610006002, 610006001, '2026');
insert into public.football_teams (id, name) values (610006004, 'A'), (610006005, 'B');
insert into public.football_fixtures (id, league_id, season_id, state_id, state_name, state_code, name, starts_at, is_live)
values (610006003, 610006001, 610006002, 1, 'Not started', 'NS', 'Heatmap', now()+interval '1 hour', false);
insert into public.football_fixture_participants (fixture_id, team_id, location)
values (610006003, 610006004, 'home'), (610006003, 610006005, 'away');

do $test$
declare
  fan_a uuid := '55555555-5555-4555-8555-555555555561';
  fan_b uuid := '55555555-5555-4555-8555-555555555562';
  fid bigint := 610006003;
begin
  if has_function_privilege('anon', 'public.get_active_fixture_fan_totals(bigint)', 'execute')
    or has_function_privilege('authenticated', 'public.get_active_fixture_fan_totals(bigint)', 'execute')
    or not has_function_privilege('service_role', 'public.get_active_fixture_fan_totals(bigint)', 'execute')
  then raise exception 'Only the API can read aggregates'; end if;

  perform public.cheer_for_fixture(fan_a, fid, 610006004);
  perform public.cheer_for_fixture(fan_b, fid, 610006004);
  if not exists (select 1 from public.get_active_fixture_fan_totals(fid)
    where team_id=610006004 and supporters=2 and updated_at is not null)
  then raise exception 'Missing active fans'; end if;

  -- Do not run the scheduled reconciliation or send another heartbeat after expiry.
  update public.fixture_fan_support set expires_at=now() where fixture_id=fid and user_id=fan_a;
  if not exists (select 1 from public.get_active_fixture_fan_totals(fid)
    where team_id=610006004 and supporters=1)
  then raise exception 'Expired fan included'; end if;

  perform public.cheer_for_fixture(fan_b, fid, 610006005);
  if (select count(*) from public.get_active_fixture_fan_totals(fid)) <> 1
    or not exists (select 1 from public.get_active_fixture_fan_totals(fid)
      where team_id=610006005 and supporters=1)
  then raise exception 'Switch counted twice'; end if;
  update public.fixture_fan_support set expires_at=now()-interval '1 minute' where fixture_id=fid;
  if exists (select 1 from public.get_active_fixture_fan_totals(fid))
  then raise exception 'Stale totals after final fan left'; end if;
end;
$test$;

rollback;
