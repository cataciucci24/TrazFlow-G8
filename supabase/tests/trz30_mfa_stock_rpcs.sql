-- Claims controladas; fixtures transaccionales, no JWT de Auth real.
begin;
create function pg_temp.ok(value boolean, message text) returns void language plpgsql as $$
begin if value is not true then raise exception 'TRZ30 stock: %', message; end if; end $$;
create function pg_temp.actor(id uuid, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub',id,'role','authenticated','aal',aal)::text,true);
end $$;
create function pg_temp.check_mfa(statement text, expected boolean) returns void language plpgsql as $$
declare denied boolean := false; message text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics message = message_text;
    denied := sqlstate = '42501' and message = 'Se requiere completar la verificación MFA';
    if not denied and expected then raise; end if;
  end;
  if denied is distinct from expected then raise exception 'TRZ30 stock: MFA inesperado para %', statement; end if;
end $$;

insert into auth.users(id,email) values
 ('23000000-0000-0000-0012-000000000001','trz30-stock-manager@test.invalid'),
 ('23000000-0000-0000-0012-000000000002','trz30-stock-other@test.invalid'),
 ('23000000-0000-0000-0012-000000000003','trz30-stock-operator@test.invalid');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
 ('23000000-0000-0000-0013-000000000001','23000000-0000-0000-0012-000000000001','totp','verified',now(),now());
insert into public.companies(id,name) values
 ('23000000-0000-0000-0014-000000000001','TRZ30 stock A'),
 ('23000000-0000-0000-0014-000000000002','TRZ30 stock B');
insert into public.users(id,company_id,name,email,role) values
 ('23000000-0000-0000-0012-000000000001','23000000-0000-0000-0014-000000000001','Manager','trz30-stock-manager@test.invalid','logistics_manager'),
 ('23000000-0000-0000-0012-000000000002','23000000-0000-0000-0014-000000000002','Otro','trz30-stock-other@test.invalid','logistics_manager'),
 ('23000000-0000-0000-0012-000000000003','23000000-0000-0000-0014-000000000001','Operador','trz30-stock-operator@test.invalid','warehouse_operator');
insert into public.warehouses(company_id,code,name) values
 ('23000000-0000-0000-0014-000000000001','DEP-01','Depósito A');
insert into public.products(id,company_id,sku,name,unit_of_measure) values
 ('23000000-0000-0000-0015-000000000001','23000000-0000-0000-0014-000000000001','TRZ30-STOCK','Producto','unidades');
insert into public.batches(id,product_id,batch_number,quantity) values
 ('23000000-0000-0000-0016-000000000001','23000000-0000-0000-0015-000000000001','TRZ30-STOCK-LOTE',10);

set local role authenticated;
select pg_temp.actor('23000000-0000-0000-0012-000000000001','aal1');
select pg_temp.check_mfa(s,true) from unnest(array[
 $$select * from public.get_lot_traceability('TRZ30-STOCK-LOTE')$$,
 $$select public.assign_pallet_location(null,null,null)$$,
 $$select public.erp_sync_apply_products(null,'[]'::jsonb)$$,
 $$select public.erp_sync_apply_lots(null,'[]'::jsonb)$$,
 $$select public.erp_sync_apply_stock(null,'[]'::jsonb)$$,
 $$select * from public.erp_stock_overview()$$,
 $$select public.erp_set_batch_picking_policy(null,null)$$,
 $$select * from public.request_erp_stock_entry(null,null,null,null,null)$$,
 $$select public.import_stock_rows(null,'manual',true,'[]'::jsonb)$$,
 $$select * from public.create_pallet_with_items('[]'::jsonb,null)$$,
 $$select * from public.return_pallet_to_warehouse(null,null)$$
]) s;

select pg_temp.actor('23000000-0000-0000-0012-000000000001','aal2');
select pg_temp.ok((select count(*)=1 from public.get_lot_traceability('TRZ30-STOCK-LOTE')), 'AAL2 lee lote propio');
select pg_temp.ok(public.import_stock_rows(null,'manual',true,'[]'::jsonb) is not null, 'AAL2 importa en modo validación');
select pg_temp.ok((select count(*)=0 from public.erp_stock_overview()), 'AAL2 consulta stock sin saldos');
select pg_temp.ok((select count(*)=1 from public.create_pallet_with_items(
  jsonb_build_array(jsonb_build_object('batch_id','23000000-0000-0000-0016-000000000001','quantity',1)), 'DEP-01')),
  'AAL2 crea pallet');
select set_config('test.trz30_stock_qr',(select qr_code from public.pallets where batch_id='23000000-0000-0000-0016-000000000001'),true);
select pg_temp.ok((select outcome='already_in_warehouse' from public.return_pallet_to_warehouse(current_setting('test.trz30_stock_qr'),'prueba')),
  'AAL2 conserva resultado de retorno');
select public.erp_set_batch_picking_policy('23000000-0000-0000-0014-000000000001','lifo');
select pg_temp.check_mfa(s,false) from unnest(array[
 $$select public.assign_pallet_location(null,null,null)$$,
 $$select public.erp_sync_apply_products(null,'[]'::jsonb)$$,
 $$select public.erp_sync_apply_lots(null,'[]'::jsonb)$$,
 $$select public.erp_sync_apply_stock(null,'[]'::jsonb)$$,
 $$select public.erp_set_batch_picking_policy(null,null)$$,
 $$select * from public.request_erp_stock_entry(null,null,null,null,null)$$,
 $$select * from public.create_pallet_with_items('[]'::jsonb,null)$$,
 $$select * from public.return_pallet_to_warehouse(null,null)$$
]) s;

select pg_temp.actor('23000000-0000-0000-0012-000000000002','aal1');
select pg_temp.ok((select count(*)=0 from public.get_lot_traceability('TRZ30-STOCK-LOTE')), 'empresa distinta no ve lote');
select pg_temp.ok(public.import_stock_rows(null,'manual',true,'[]'::jsonb) is not null, 'manager sin MFA funciona con AAL1');
select pg_temp.actor('23000000-0000-0000-0012-000000000003','aal1');
select pg_temp.ok((select count(*)=0 from public.get_lot_traceability('TRZ30-STOCK-LOTE')), 'depósito conserva restricción de trazabilidad');
do $$ begin
  begin perform public.import_stock_rows(null,'manual',true,'[]'::jsonb); raise exception 'TRZ30 stock: operador no debe importar';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select public.erp_set_batch_picking_policy('23000000-0000-0000-0014-000000000001','fifo');
reset role;
select pg_temp.ok((select batch_picking_policy='fifo' from public.erp_company_settings where company_id='23000000-0000-0000-0014-000000000001'), 'servicio mantiene sincronización');
rollback;
