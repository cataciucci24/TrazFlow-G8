-- Claims simuladas y fixtures con rollback; las políticas no prueban Auth real.
begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TRZ-30 RLS: %', message; end if; end;
$$;
create function pg_temp.actor(id uuid, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', id, 'role', 'authenticated', 'aal', aal)::text, true);
end;
$$;
create function pg_temp.expect_product_insert_denied(company uuid, sku text) returns void language plpgsql as $$
begin
  begin
    insert into public.products (company_id, sku, name, unit_of_measure) values (company, sku, sku, 'unidades');
  exception when insufficient_privilege then return;
  end;
  raise exception 'TRZ-30 RLS: INSERT debió ser denegado';
end;
$$;

insert into auth.users(id, email) values
 ('23000000-0000-0000-0002-000000000001','trz30-rls-manager@test.invalid'),
 ('23000000-0000-0000-0002-000000000002','trz30-rls-operator@test.invalid'),
 ('23000000-0000-0000-0002-000000000003','trz30-rls-other@test.invalid'),
 ('23000000-0000-0000-0002-000000000004','trz30-rls-new@test.invalid'),
 ('23000000-0000-0000-0002-000000000005','trz30-rls-driver@test.invalid');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
 ('23000000-0000-0000-0003-000000000001','23000000-0000-0000-0002-000000000001','totp','verified',now(),now()),
 ('23000000-0000-0000-0003-000000000004','23000000-0000-0000-0002-000000000004','totp','unverified',now(),now());
insert into public.companies(id,name) values
 ('23000000-0000-0000-0004-000000000001','TRZ30 A'),
 ('23000000-0000-0000-0004-000000000002','TRZ30 B');
insert into public.users(id,company_id,name,email,role) values
 ('23000000-0000-0000-0002-000000000001','23000000-0000-0000-0004-000000000001','Manager','trz30-rls-manager@test.invalid','logistics_manager'),
 ('23000000-0000-0000-0002-000000000002','23000000-0000-0000-0004-000000000001','Operador','trz30-rls-operator@test.invalid','warehouse_operator'),
 ('23000000-0000-0000-0002-000000000003','23000000-0000-0000-0004-000000000002','Otro','trz30-rls-other@test.invalid','logistics_manager'),
 ('23000000-0000-0000-0002-000000000005','23000000-0000-0000-0004-000000000001','Chofer','trz30-rls-driver@test.invalid','driver_operator');
insert into public.products(id,company_id,sku,name,unit_of_measure) values
 ('23000000-0000-0000-0005-000000000001','23000000-0000-0000-0004-000000000001','TRZ30-A','A','unidades'),
 ('23000000-0000-0000-0005-000000000002','23000000-0000-0000-0004-000000000002','TRZ30-B','B','unidades');

select pg_temp.assert_true((select count(*) = 31 from pg_policies where schemaname='public' and policyname='trz30_mfa_authenticated' and permissive='RESTRICTIVE' and cmd='ALL' and roles='{authenticated}'), '31 políticas restrictivas');

set local role authenticated;
select pg_temp.actor('23000000-0000-0000-0002-000000000002','aal1');
select pg_temp.assert_true((select count(*)=1 from public.products where id in ('23000000-0000-0000-0005-000000000001','23000000-0000-0000-0005-000000000002')), 'sin MFA lee solo su empresa');
select pg_temp.expect_product_insert_denied('23000000-0000-0000-0004-000000000001','TRZ30-OP');
select pg_temp.actor('23000000-0000-0000-0002-000000000005','aal1');
select pg_temp.assert_true((select count(*)=1 from public.products where id in ('23000000-0000-0000-0005-000000000001','23000000-0000-0000-0005-000000000002')), 'chofer lee solo su empresa');
select pg_temp.expect_product_insert_denied('23000000-0000-0000-0004-000000000001','TRZ30-DRIVER');
select pg_temp.actor('23000000-0000-0000-0002-000000000003','aal1');
insert into public.products(id,company_id,sku,name,unit_of_measure) values ('23000000-0000-0000-0005-000000000004','23000000-0000-0000-0004-000000000002','TRZ30-AAL1','AAL1','unidades');
with deleted as (delete from public.products where id='23000000-0000-0000-0005-000000000004' returning 1) select pg_temp.assert_true((select count(*)=1 from deleted), 'manager sin MFA escribe con AAL1');

select pg_temp.actor('23000000-0000-0000-0002-000000000001','aal1');
select pg_temp.assert_true((select count(*)=0 from public.products where id='23000000-0000-0000-0005-000000000001'), 'factor verificado y AAL1 no lee');
select pg_temp.expect_product_insert_denied('23000000-0000-0000-0004-000000000001','TRZ30-DENIED');
with updated as (update public.products set name='No permitido' where id='23000000-0000-0000-0005-000000000001' returning 1) select pg_temp.assert_true((select count(*)=0 from updated), 'AAL1 no actualiza');
with deleted as (delete from public.products where id='23000000-0000-0000-0005-000000000001' returning 1) select pg_temp.assert_true((select count(*)=0 from deleted), 'AAL1 no elimina');

select pg_temp.actor('23000000-0000-0000-0002-000000000001','aal2');
select pg_temp.assert_true((select count(*)=1 from public.products where id in ('23000000-0000-0000-0005-000000000001','23000000-0000-0000-0005-000000000002')), 'AAL2 mantiene aislamiento');
select pg_temp.expect_product_insert_denied('23000000-0000-0000-0004-000000000002','TRZ30-OTHER');
insert into public.products(id,company_id,sku,name,unit_of_measure) values ('23000000-0000-0000-0005-000000000003','23000000-0000-0000-0004-000000000001','TRZ30-NEW','Nuevo','unidades');
do $$
begin
  begin
    update public.products set company_id='23000000-0000-0000-0004-000000000002' where id='23000000-0000-0000-0005-000000000003';
    raise exception 'TRZ-30 RLS: UPDATE a otra empresa debió fallar';
  exception when insufficient_privilege then null;
  end;
end;
$$;
with updated as (update public.products set name='Editado' where id='23000000-0000-0000-0005-000000000003' returning 1) select pg_temp.assert_true((select count(*)=1 from updated), 'AAL2 actualiza');
with deleted as (delete from public.products where id='23000000-0000-0000-0005-000000000003' returning 1) select pg_temp.assert_true((select count(*)=1 from deleted), 'AAL2 elimina');

select pg_temp.actor('23000000-0000-0000-0002-000000000004','aal1');
insert into public.access_requests(user_id,company_id,requested_role,status) values ('23000000-0000-0000-0002-000000000004','23000000-0000-0000-0004-000000000001','warehouse_operator','pending');
select pg_temp.assert_true((select count(*)=1 from public.access_requests where user_id='23000000-0000-0000-0002-000000000004'), 'onboarding AAL1 con factor no verificado');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"23000000-0000-0000-0002-000000000001","aal":"aal3"}', true);
select pg_temp.assert_true((select count(*)=0 from public.products), 'AAL inválido no permite lectura');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"invalid","aal":"aal2"}', true);
do $$
begin
  begin
    if exists (select 1 from public.products) then raise exception 'TRZ-30 RLS: sub inválido permitió lectura'; end if;
  exception when invalid_text_representation then null;
  end;
end;
$$;
reset role;
set local role service_role;
select pg_temp.assert_true((select count(*)=2 from public.products where id in ('23000000-0000-0000-0005-000000000001','23000000-0000-0000-0005-000000000002')), 'service_role conserva acceso');
reset role;
rollback;
