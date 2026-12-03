-- TRZ-74. Solo base LOCAL migrada. Todos los fixtures se revierten.
begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'TRZ-74: %', message; end if;
end; $$;
create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
  select ('74000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.co(n integer) returns uuid language sql immutable as $$
  select ('74000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.actor(n integer, aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', pg_temp.uid(n)::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.uid(n), 'role', 'authenticated', 'aal', aal)::text, true);
end; $$;
create function pg_temp.expect_failure(call text, expected_code text) returns void language plpgsql as $$
begin
  begin
    execute call;
  exception when others then
    if sqlstate = expected_code then return; end if;
    raise;
  end;
  raise exception 'TRZ-74: % debió fallar con %', call, expected_code;
end; $$;
create function pg_temp.resubmit(company integer, role text) returns text language sql immutable as $$
  select format('select public.resubmit_access_request(%L, %L)', pg_temp.co(company), role);
$$;

-- 1 manager A · 2 manager B · 3 solicitante · 4 pendiente · 5 aprobado sin perfil · 6 con 2FA · 7 sin solicitud · 8 rechazado con perfil
insert into public.companies(id, name) values (pg_temp.co(1), 'TRZ74 A'), (pg_temp.co(2), 'TRZ74 B');
insert into auth.users(id, email, raw_user_meta_data)
select pg_temp.uid(n), 'trz74-' || n || '@test.local', '{"name":"Persona"}' from generate_series(1, 8) n;
insert into public.users(id, company_id, name, email, role) values
  (pg_temp.uid(1), pg_temp.co(1), 'M A', 'trz74-1@test.local', 'logistics_manager'),
  (pg_temp.uid(2), pg_temp.co(2), 'M B', 'trz74-2@test.local', 'logistics_manager'),
  (pg_temp.uid(8), pg_temp.co(1), 'P', 'trz74-8@test.local', 'driver_operator');
insert into public.access_requests(id, user_id, company_id, requested_role, status, created_at)
select pg_temp.uid(n), pg_temp.uid(n), pg_temp.co(1), 'driver_operator',
  case n when 5 then 'approved' when 6 then 'rejected' when 8 then 'rejected' else 'pending' end, now() - interval '3 days'
from unnest(array[3, 4, 5, 6, 8]) n;
insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), pg_temp.uid(6), 'totp', 'verified', now(), now());

select pg_temp.assert_true(not has_function_privilege('anon', 'public.resubmit_access_request(uuid, text)', 'EXECUTE'), 'anon sin ejecución');
select pg_temp.assert_true(not has_table_privilege('authenticated', 'public.access_request_rejections', p), 'sin ' || p)
from unnest(array['INSERT', 'UPDATE', 'DELETE']) p;
select pg_temp.assert_true(not has_column_privilege('authenticated', 'public.access_request_rejections', 'rejected_by', 'SELECT'), 'rejected_by no visible');

set local role authenticated;
-- Solo desde rejected.
select pg_temp.actor(3);
select pg_temp.expect_failure(pg_temp.resubmit(2, 'warehouse_operator'), 'P7401');
select pg_temp.actor(5);
select pg_temp.expect_failure(pg_temp.resubmit(2, 'warehouse_operator'), 'P7401');
select pg_temp.actor(7);
select pg_temp.expect_failure(pg_temp.resubmit(2, 'warehouse_operator'), 'P7401');
select pg_temp.actor(8);
select pg_temp.expect_failure(pg_temp.resubmit(2, 'warehouse_operator'), 'P7402');
-- 2FA: aal1 no alcanza, aal2 sí.
select pg_temp.actor(6);
select pg_temp.expect_failure(pg_temp.resubmit(1, 'warehouse_operator'), '42501');
select pg_temp.actor(6, 'aal2');
select public.resubmit_access_request(pg_temp.co(1), 'warehouse_operator');

-- El rechazo queda registrado.
select pg_temp.actor(1);
select public.reject_access_request(pg_temp.uid(3));
reset role;
select pg_temp.assert_true((select rejected_by = pg_temp.uid(1) and rejected_at is not null and company_id = pg_temp.co(1)
  and requested_role = 'driver_operator' and requested_at < now() - interval '2 days'
  from public.access_request_rejections where user_id = pg_temp.uid(3)), 'registra quién, cuándo y qué se pidió');
set local role authenticated;

select pg_temp.actor(4);
select pg_temp.assert_true((select count(*) = 0 from public.access_request_rejections), 'no ve rechazos ajenos');
select pg_temp.actor(3);
select pg_temp.assert_true((select count(*) = 1 from public.access_request_rejections), 'cuenta su rechazo');
select pg_temp.expect_failure(pg_temp.resubmit(2, 'logistics_manager'), 'P7404');
select pg_temp.expect_failure(pg_temp.resubmit(2, null), 'P7404');
select pg_temp.expect_failure(pg_temp.resubmit(9, 'driver_operator'), 'P7404');
select pg_temp.expect_failure('select public.resubmit_access_request(null, ''driver_operator'')', 'P7404');
-- Un update directo no cambia la solicitud.
do $$ begin
  begin update public.access_requests set status = 'pending'; exception when insufficient_privilege then null; end;
end $$;
select pg_temp.assert_true((select status = 'rejected' from public.access_requests), 'sin update directo');

-- Reenvío a otra empresa y otro rol: misma fila, fecha nueva.
select public.resubmit_access_request(pg_temp.co(2), 'warehouse_operator');
select pg_temp.assert_true((select id = pg_temp.uid(3) and status = 'pending' and company_id = pg_temp.co(2)
  and requested_role = 'warehouse_operator' and created_at = now() from public.access_requests), 'vuelve a pending');
select pg_temp.expect_failure(pg_temp.resubmit(1, 'driver_operator'), 'P7401'); -- doble envío
select pg_temp.actor(1);
select pg_temp.assert_true(not exists (select 1 from public.get_pending_access_requests() where user_id = pg_temp.uid(3)), 'A ya no la ve');
select pg_temp.expect_failure(format('select public.reject_access_request(%L)', pg_temp.uid(3)), 'P3811');
select pg_temp.actor(2);
select pg_temp.assert_true((select count(*) = 1 from public.get_pending_access_requests()), 'B la ve');

-- Límite: tres solicitudes en total.
select public.reject_access_request(pg_temp.uid(3));
select pg_temp.actor(3);
select public.resubmit_access_request(pg_temp.co(1), 'driver_operator');
select pg_temp.actor(1);
select public.reject_access_request(pg_temp.uid(3));
select pg_temp.actor(3);
select pg_temp.assert_true((select count(*) = 3 from public.access_request_rejections), 'conserva los tres rechazos');
select pg_temp.expect_failure(pg_temp.resubmit(1, 'driver_operator'), 'P7403');

-- Una solicitud reenviada se aprueba normalmente.
select pg_temp.actor(1);
select public.approve_access_request(pg_temp.uid(6));
reset role;
select pg_temp.assert_true((select role = 'warehouse_operator' from public.users where id = pg_temp.uid(6)), 'aprueba con el rol nuevo');
rollback;
