-- Claims simuladas; fixtures Auth y datos operativos solo dentro de rollback.
begin;
create function pg_temp.ok(value boolean, message text) returns void language plpgsql as $$
begin if value is not true then raise exception 'TRZ30 RPC: %', message; end if; end $$;
create function pg_temp.actor(id uuid, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', id, 'role', 'authenticated', 'aal', aal)::text, true);
end $$;
create function pg_temp.denied(qr text) returns void language plpgsql as $$
declare n integer;
begin
  for n in 1..3 loop
    begin
      case n
        when 1 then perform * from public.get_expiration_thresholds();
        when 2 then perform * from public.get_pallet_scan_details(qr);
        when 3 then perform * from public.get_company_subscription_access();
      end case;
      raise exception 'TRZ30 RPC: función % debía rechazar AAL1', n;
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;

insert into auth.users(id,email) values
 ('23000000-0000-0000-0006-000000000001','trz30-rpc-manager@test.invalid'),
 ('23000000-0000-0000-0006-000000000002','trz30-rpc-operator@test.invalid'),
 ('23000000-0000-0000-0006-000000000003','trz30-rpc-driver@test.invalid'),
 ('23000000-0000-0000-0006-000000000004','trz30-rpc-other@test.invalid'),
 ('23000000-0000-0000-0006-000000000005','trz30-rpc-new@test.invalid');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
 ('23000000-0000-0000-0007-000000000001','23000000-0000-0000-0006-000000000001','totp','verified',now(),now());
insert into public.companies(id,name,expiration_critical_days) values
 ('23000000-0000-0000-0008-000000000001','TRZ30 RPC A',20),
 ('23000000-0000-0000-0008-000000000002','TRZ30 RPC B',25);
insert into public.users(id,company_id,name,email,role) values
 ('23000000-0000-0000-0006-000000000001','23000000-0000-0000-0008-000000000001','Manager','trz30-rpc-manager@test.invalid','logistics_manager'),
 ('23000000-0000-0000-0006-000000000002','23000000-0000-0000-0008-000000000001','Operador','trz30-rpc-operator@test.invalid','warehouse_operator'),
 ('23000000-0000-0000-0006-000000000003','23000000-0000-0000-0008-000000000001','Chofer','trz30-rpc-driver@test.invalid','driver_operator'),
 ('23000000-0000-0000-0006-000000000004','23000000-0000-0000-0008-000000000002','Otra empresa','trz30-rpc-other@test.invalid','logistics_manager');
insert into public.company_plans(company_id,plan_code)
select id,(select code from public.subscription_plans order by code limit 1) from public.companies
where id in ('23000000-0000-0000-0008-000000000001','23000000-0000-0000-0008-000000000002');
insert into public.warehouses(company_id,code,name) values ('23000000-0000-0000-0008-000000000001','DEP-01','Depósito');
insert into public.products(id,company_id,sku,name,unit_of_measure) values
 ('23000000-0000-0000-0009-000000000001','23000000-0000-0000-0008-000000000001','TRZ30-RPC','Producto','unidades');
insert into public.batches(id,product_id,batch_number,quantity) values
 ('23000000-0000-0000-0010-000000000001','23000000-0000-0000-0009-000000000001','TRZ30-RPC',10);
insert into public.pallets(id,company_id,batch_id,status,quantity) values
 ('23000000-0000-0000-0011-000000000001','23000000-0000-0000-0008-000000000001','23000000-0000-0000-0010-000000000001','in_warehouse',1);
select set_config('test.trz30_qr',(select qr_code from public.pallets where id='23000000-0000-0000-0011-000000000001'),true);

select pg_temp.ok(not has_function_privilege('anon','public.get_expiration_thresholds()','execute')
 and not has_function_privilege('anon','public.get_company_subscription_access()','execute')
 and not has_function_privilege('anon','public.get_pallet_scan_details(text)','execute'), 'sin permisos anon');
select pg_temp.ok(not has_function_privilege('service_role','public.get_expiration_thresholds()','execute')
 and has_function_privilege('service_role','public.get_company_subscription_access()','execute')
 and has_function_privilege('service_role','public.get_pallet_scan_details(text)','execute'), 'grants de servicio conservados');

set local role authenticated;
select pg_temp.actor('23000000-0000-0000-0006-000000000002','aal1');
select pg_temp.ok((select critical_days=20 from public.get_expiration_thresholds()),'operador AAL1 sin MFA');
select pg_temp.ok((select count(*)=1 from public.get_pallet_scan_details(current_setting('test.trz30_qr'))),'operador AAL1 ve pallet propio');
select pg_temp.ok((select count(*)=1 from public.get_company_subscription_access()),'operador ve suscripción');
select pg_temp.actor('23000000-0000-0000-0006-000000000001','aal1');
select pg_temp.denied(current_setting('test.trz30_qr'));
select pg_temp.actor('23000000-0000-0000-0006-000000000001','aal3');
select pg_temp.denied(current_setting('test.trz30_qr'));
select pg_temp.actor('23000000-0000-0000-0006-000000000001','aal2');
select pg_temp.ok((select critical_days=20 from public.get_expiration_thresholds()),'manager AAL2');
select pg_temp.ok((select count(*)=1 from public.get_pallet_scan_details(current_setting('test.trz30_qr'))),'manager AAL2 ve pallet');
select pg_temp.ok((select count(*)=1 from public.get_company_subscription_access()),'manager AAL2 ve suscripción');
select pg_temp.actor('23000000-0000-0000-0006-000000000004','aal1');
select pg_temp.ok((select critical_days=25 from public.get_expiration_thresholds()),'umbrales de otra empresa');
select pg_temp.ok((select count(*)=0 from public.get_pallet_scan_details(current_setting('test.trz30_qr'))),'otra empresa no ve pallet');
select pg_temp.actor('23000000-0000-0000-0006-000000000003','aal1');
select pg_temp.ok((select count(*)=0 from public.get_pallet_scan_details(current_setting('test.trz30_qr'))),'chofer sin asignación no ve pallet');
select pg_temp.ok((select count(*)=1 from public.get_company_subscription_access()),'chofer puede consultar suscripción');
select pg_temp.actor('23000000-0000-0000-0006-000000000005','aal1');
select pg_temp.ok((select count(*)=0 from public.get_company_subscription_access()),'onboarding sin perfil no inventa suscripción');
reset role;

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role","sub":"23000000-0000-0000-0006-000000000001"}',true);
select pg_temp.ok((select count(*)=1 from public.get_company_subscription_access()),'service_role conserva consulta con identidad');
select pg_temp.ok((select count(*)=1 from public.get_pallet_scan_details(current_setting('test.trz30_qr'))),'service_role conserva consulta de pallet con identidad');
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select pg_temp.ok((select count(*)=0 from public.get_company_subscription_access()),'servicio sin identidad no obtiene suscripción');
reset role;
rollback;
