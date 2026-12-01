-- Prueba SQL con claims simuladas y fixtures transaccionales; no verifica JWT reales.
begin;
create function pg_temp.assert_mfa(expected boolean, label text) returns void
language plpgsql as $$
begin
  if public.mfa_assurance_satisfied() is distinct from expected then
    raise exception 'TRZ-30: %', label;
  end if;
end;
$$;

insert into auth.users (id, email) values
  ('23000000-0000-0000-0000-000000000001', 'trz30-no-factor@test.invalid'),
  ('23000000-0000-0000-0000-000000000002', 'trz30-pending@test.invalid'),
  ('23000000-0000-0000-0000-000000000003', 'trz30-verified@test.invalid');

-- Solo fixtures: la transacción y sus cambios en Auth se revierten al finalizar.
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values
  ('23000000-0000-0000-0001-000000000002', '23000000-0000-0000-0000-000000000002', 'totp', 'unverified', now(), now()),
  ('23000000-0000-0000-0001-000000000003', '23000000-0000-0000-0000-000000000003', 'totp', 'verified', now(), now());

do $$
begin
  if not has_function_privilege('authenticated', 'public.mfa_assurance_satisfied()', 'execute')
    or has_function_privilege('anon', 'public.mfa_assurance_satisfied()', 'execute')
    or has_function_privilege('service_role', 'public.mfa_assurance_satisfied()', 'execute') then
    raise exception 'TRZ-30: permisos de ejecución incorrectos';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000001","aal":"aal1"}', true);
select pg_temp.assert_mfa(true, 'usuario sin factor en AAL1');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000002","aal":"aal1"}', true);
select pg_temp.assert_mfa(true, 'factor pendiente no exige AAL2');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000003","aal":"aal1"}', true);
select pg_temp.assert_mfa(false, 'factor verificado bloquea AAL1');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000003","aal":"aal2"}', true);
select pg_temp.assert_mfa(true, 'factor verificado permite AAL2');
select set_config('request.jwt.claims', '{}', true);
select pg_temp.assert_mfa(false, 'sin sesión');
select set_config('request.jwt.claims', '{"role":"anon","sub":"23000000-0000-0000-0000-000000000001","aal":"aal1"}', true);
select pg_temp.assert_mfa(false, 'rol inválido');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000001"}', true);
select pg_temp.assert_mfa(false, 'AAL ausente');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000001","aal":"aal3"}', true);
select pg_temp.assert_mfa(false, 'AAL desconocido');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"invalid","aal":"aal2"}', true);
select pg_temp.assert_mfa(false, 'identidad inválida');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0000-000000000099","aal":"aal2"}', true);
select pg_temp.assert_mfa(false, 'identidad inexistente');
select set_config('request.jwt.claims', '{invalid', true);
select pg_temp.assert_mfa(false, 'claims JSON inválidas');
reset role;
rollback;
