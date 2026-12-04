-- Claims simuladas. Las filas de Auth y Storage son fixtures con rollback.
begin;
create function pg_temp.ok(value boolean, message text) returns void language plpgsql as $$
begin if value is not true then raise exception 'TRZ30 cobertura: %', message; end if; end $$;
create function pg_temp.actor(id uuid, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',id,'role','authenticated','aal',aal)::text,true);
end $$;

insert into auth.users(id,email) values
 ('23000000-0000-0000-0017-000000000001','trz30-final-manager@test.invalid'),
 ('23000000-0000-0000-0017-000000000002','trz30-final-driver@test.invalid'),
 ('23000000-0000-0000-0017-000000000003','trz30-final-warehouse@test.invalid'),
 ('23000000-0000-0000-0017-000000000004','trz30-final-other@test.invalid'),
 ('23000000-0000-0000-0017-000000000005','trz30-final-new@test.invalid');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
 ('23000000-0000-0000-0018-000000000001','23000000-0000-0000-0017-000000000001','totp','verified',now(),now()),
 ('23000000-0000-0000-0018-000000000002','23000000-0000-0000-0017-000000000002','totp','verified',now(),now());
insert into public.companies(id,name) values
 ('23000000-0000-0000-0019-000000000001','TRZ30 final A'),
 ('23000000-0000-0000-0019-000000000002','TRZ30 final B');
insert into public.users(id,company_id,name,email,role) values
 ('23000000-0000-0000-0017-000000000001','23000000-0000-0000-0019-000000000001','Manager','trz30-final-manager@test.invalid','logistics_manager'),
 ('23000000-0000-0000-0017-000000000002','23000000-0000-0000-0019-000000000001','Chofer','trz30-final-driver@test.invalid','driver_operator'),
 ('23000000-0000-0000-0017-000000000003','23000000-0000-0000-0019-000000000001','Depósito','trz30-final-warehouse@test.invalid','warehouse_operator'),
 ('23000000-0000-0000-0017-000000000004','23000000-0000-0000-0019-000000000002','Otro','trz30-final-other@test.invalid','warehouse_operator');
insert into public.distributors(id,company_id,name) values
 ('23000000-0000-0000-0020-000000000001','23000000-0000-0000-0019-000000000001','TRZ30 destinatario');
insert into public.dispatch_orders(id,company_id,distributor_id,created_by,status,estimated_dispatch_date,confirmed_at,driver_id) values
 ('23000000-0000-0000-0021-000000000001','23000000-0000-0000-0019-000000000001','23000000-0000-0000-0020-000000000001','23000000-0000-0000-0017-000000000001','confirmed',current_date,now(),'23000000-0000-0000-0017-000000000002');
insert into storage.objects(bucket_id,name,metadata) values
 ('delivery-receipts','23000000-0000-0000-0019-000000000001/23000000-0000-0000-0021-000000000001/previo.jpg','{}');

-- Las 69 funciones de TRZ-30; inventario, TRZ-74 y USB3 tienen suites MFA propias.
select pg_temp.ok((select count(*)=69 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute')
 and p.proname not in ('inventory_count_start','inventory_count_scan','inventory_count_close','resubmit_access_request',
     'inventory_count_scan_result','associate_external_pallet_code','resolve_pallet_scan')
 and position('mfa_assurance_satisfied' in p.prosrc)>0), 'inventario de funciones protegidas');

set local role authenticated;
select pg_temp.actor('23000000-0000-0000-0017-000000000001','aal1');
-- Comprobar todas las entradas PL/pgSQL con argumentos NULL tipados: ninguna
-- debe superar el control ni llegar a ejecutar sus operaciones de negocio.
do $$
declare f record; arguments text; blocked boolean; message text; tested integer := 0;
begin
  for f in select p.oid,p.proname,p.proargtypes from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where n.nspname='public' and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype
      and has_function_privilege('authenticated',p.oid,'execute') and position('mfa_assurance_satisfied' in p.prosrc)>0
      and p.proname not in ('inventory_count_start','inventory_count_scan','inventory_count_close','resubmit_access_request',
     'inventory_count_scan_result','associate_external_pallet_code','resolve_pallet_scan')
  loop
    select coalesce(string_agg('null::'||format_type(x.type_oid,null),',' order by x.ord),'') into arguments
      from unnest(f.proargtypes::oid[]) with ordinality x(type_oid,ord);
    blocked := false;
    begin
      execute format('select * from public.%I(%s)',f.proname,arguments);
    exception when insufficient_privilege then
      get stacked diagnostics message = message_text;
      if message <> 'Se requiere completar la verificación MFA' then
        raise exception 'TRZ30: % rechazó por otro motivo: %', f.oid::regprocedure, message;
      end if;
      blocked := true;
    end;
    if not blocked then raise exception 'TRZ30: % no rechazó AAL1', f.oid::regprocedure; end if;
    tested := tested + 1;
  end loop;
  if tested <> 59 then raise exception 'TRZ30: se probaron % RPC, se esperaban 59', tested; end if;
end $$;
do $$
declare message text;
begin
  begin
    perform * from public.validate_order_pallet(null,null);
    raise exception 'TRZ30: wrapper de validación no rechazó MFA';
  exception when insufficient_privilege then
    get stacked diagnostics message = message_text;
    if message <> 'Se requiere completar la verificación MFA' then raise; end if;
  end;
  begin
    perform * from public.confirm_delivery_pallet(null,null,null);
    raise exception 'TRZ30: wrapper de recepción no rechazó MFA';
  exception when insufficient_privilege then
    get stacked diagnostics message = message_text;
    if message <> 'Se requiere completar la verificación MFA' then raise; end if;
  end;
end $$;
select pg_temp.ok(public.auth_company_id() is null and public.auth_role() is null, 'helpers de perfil no revelan información');
select pg_temp.ok(public.pallet_belongs_to_auth_company(gen_random_uuid()) is null, 'helper pallet no revela información');
select pg_temp.ok(public.pallet_in_active_order(gen_random_uuid()) is null, 'helper de orden no revela información');
select pg_temp.ok((select count(*)=0 from public.driver_distributor_ids()), 'helper de chofer no revela asignaciones');
do $$
declare f record; arguments text; revealed integer; tested integer := 0;
begin
  for f in select p.oid,p.proname,p.proargtypes from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where n.nspname='public' and l.lanname='sql' and p.prorettype<>'trigger'::regtype
      and has_function_privilege('authenticated',p.oid,'execute') and position('mfa_assurance_satisfied' in p.prosrc)>0
      and p.proname <> 'resolve_pallet_scan'
  loop
    select coalesce(string_agg('null::'||format_type(x.type_oid,null),',' order by x.ord),'') into arguments
      from unnest(f.proargtypes::oid[]) with ordinality x(type_oid,ord);
    execute format('select count(*) from public.%I(%s) as mfa_result(value) where mfa_result.value is not null',f.proname,arguments) into revealed;
    if revealed <> 0 then raise exception 'TRZ30: % reveló datos en AAL1',f.oid::regprocedure; end if;
    tested := tested + 1;
  end loop;
  if tested <> 10 then raise exception 'TRZ30: se probaron % auxiliares, se esperaban 10',tested; end if;
end $$;
select pg_temp.ok((select count(*)=0 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'manager AAL1 no lee comprobante');
select pg_temp.actor('23000000-0000-0000-0017-000000000001','aal3');
select pg_temp.ok((select count(*)=0 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'AAL inválido no lee comprobante');
select pg_temp.actor('23000000-0000-0000-0017-000000000001','aal2');
select pg_temp.ok((select count(*)=1 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'manager AAL2 lee comprobante propio');
select pg_temp.ok((select count(*)>=1 from public.get_company_plan_usage()), 'manager AAL2 ejecuta función de plan');
select pg_temp.actor('23000000-0000-0000-0017-000000000003','aal1');
select pg_temp.ok((select count(*)=1 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'depósito sin MFA lee comprobante propio');
select pg_temp.actor('23000000-0000-0000-0017-000000000004','aal1');
select pg_temp.ok((select count(*)=0 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'empresa distinta no lee comprobante');
select pg_temp.actor('23000000-0000-0000-0017-000000000002','aal1');
do $$ begin
  begin
    insert into storage.objects(bucket_id,name) values ('delivery-receipts','23000000-0000-0000-0019-000000000001/23000000-0000-0000-0021-000000000001/denegado.jpg');
    raise exception 'TRZ30: chofer AAL1 pudo subir';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.actor('23000000-0000-0000-0017-000000000002','aal2');
insert into storage.objects(bucket_id,name) values ('delivery-receipts','23000000-0000-0000-0019-000000000001/23000000-0000-0000-0021-000000000001/permitido.jpg');
select pg_temp.ok((select count(*)=2 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'chofer AAL2 sube y lee su orden');
select pg_temp.actor('23000000-0000-0000-0017-000000000005','aal1');
select pg_temp.ok((select count(*)>0 from public.get_signup_plans()), 'catálogo de onboarding sin factor');
reset role;
set local role service_role;
select pg_temp.ok((select count(*)=2 from storage.objects where bucket_id='delivery-receipts' and name like '23000000-0000-0000-0019-%'), 'servicio conserva acceso Storage');
reset role;
rollback;
