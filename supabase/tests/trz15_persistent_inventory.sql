-- TRZ-15: seguridad, atomicidad y resultados persistentes. Fixtures se revierten.
begin;
create function pg_temp.check_true(ok boolean, message text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'TRZ15: %', message; end if; end $$;
create function pg_temp.expect_error(command text, expected text) returns void language plpgsql as $$
declare state text; begin begin execute command; exception when others then get stacked diagnostics state=returned_sqlstate; if state=expected then return; end if; raise exception 'Esperado %, recibido %', expected,state; end; raise exception 'Se esperaba error %',expected; end $$;
insert into auth.users(id,email) values
('15000000-0000-0000-0000-000000000001','trz15-sql-op@example.invalid'),
('15000000-0000-0000-0000-000000000002','trz15-sql-other@example.invalid'),
('15000000-0000-0000-0000-000000000003','trz15-sql-driver@example.invalid'),
('15000000-0000-0000-0000-000000000004','trz15-sql-mfa@example.invalid');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
('15000000-0000-0000-0001-000000000004','15000000-0000-0000-0000-000000000004','totp','verified',now(),now());
insert into public.companies(id,name) values ('15000000-0000-0000-0000-000000000011','TRZ15 SQL A'),('15000000-0000-0000-0000-000000000012','TRZ15 SQL B');
insert into public.users(id,company_id,name,email,role) values
('15000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000011','Operador','trz15-sql-op@example.invalid','warehouse_operator'),
('15000000-0000-0000-0000-000000000002','15000000-0000-0000-0000-000000000012','Otro','trz15-sql-other@example.invalid','warehouse_operator'),
('15000000-0000-0000-0000-000000000003','15000000-0000-0000-0000-000000000011','Chofer','trz15-sql-driver@example.invalid','driver_operator'),
('15000000-0000-0000-0000-000000000004','15000000-0000-0000-0000-000000000011','MFA','trz15-sql-mfa@example.invalid','warehouse_operator');
insert into public.warehouses(company_id,code,name) values ('15000000-0000-0000-0000-000000000011','DEP','Depósito'),('15000000-0000-0000-0000-000000000012','DEP','Depósito');
insert into public.products(id,company_id,sku,name,unit_of_measure) values ('15000000-0000-0000-0000-000000000021','15000000-0000-0000-0000-000000000011','TRZ15','Producto','unidades');
insert into public.batches(id,company_id,product_id,batch_number,quantity) values ('15000000-0000-0000-0000-000000000031','15000000-0000-0000-0000-000000000011','15000000-0000-0000-0000-000000000021','L1',100);
insert into public.pallets(id,company_id,batch_id,qr_code,warehouse_code,status,quantity) values
('15000000-0000-0000-0000-000000000041','15000000-0000-0000-0000-000000000011','15000000-0000-0000-0000-000000000031','TRZ15-SQL-A','DEP','in_warehouse',3),
('15000000-0000-0000-0000-000000000042','15000000-0000-0000-0000-000000000011','15000000-0000-0000-0000-000000000031','TRZ15-SQL-B','DEP','in_warehouse',2);
insert into public.warehouse_locations(id,company_id,warehouse_code,code,aisle,rack,level,position)
values ('15000000-0000-0000-0000-000000000051','15000000-0000-0000-0000-000000000011','DEP','A01','A','1','1','1');
create temp table inventory_test_session(id uuid); grant all on inventory_test_session to authenticated;
create temp table inventory_operational_before as
select (select jsonb_agg(to_jsonb(p) order by p.id) from public.pallets p where p.company_id='15000000-0000-0000-0000-000000000011') as pallets,
       (select jsonb_agg(to_jsonb(b) order by b.id) from public.batches b where b.company_id='15000000-0000-0000-0000-000000000011') as batches,
       (select jsonb_agg(to_jsonb(l) order by l.id) from public.warehouse_locations l where l.company_id='15000000-0000-0000-0000-000000000011') as locations,
       (select jsonb_agg(to_jsonb(i) order by i.id) from public.pallet_items i join public.pallets p on p.id=i.pallet_id where p.company_id='15000000-0000-0000-0000-000000000011') as contents,
       (select count(*) from public.traceability_events) as events,
       (select count(*) from public.movements) as movements,
       (select count(*) from public.dispatch_orders) as orders,
       (select count(*) from public.erp_outbox_events) as outbox,
       (select count(*) from public.erp_stock_balances) as stock;
create function pg_temp.reject_inventory_snapshot() returns trigger language plpgsql as $$ begin raise exception 'Fallo simulado' using errcode='23514'; end $$;
create trigger trz15_test_reject_snapshot before insert on public.inventory_count_items for each row execute function pg_temp.reject_inventory_snapshot();
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"15000000-0000-0000-0000-000000000001","aal":"aal1"}',true);
select pg_temp.expect_error($s$select public.inventory_count_start('DEP',null)$s$,'23514');
select pg_temp.check_true((select count(*)=0 from public.inventory_count_sessions),'captura fallida no deja sesión parcial');
reset role;
drop trigger trz15_test_reject_snapshot on public.inventory_count_items;
set local role authenticated;
insert into inventory_test_session select public.inventory_count_start('DEP',null);
select pg_temp.check_true((select count(*)=2 from public.inventory_count_items where session_id=(select id from inventory_test_session)), 'captura esperados');
select pg_temp.check_true((select jsonb_array_length(snapshot->'contents')=1 from public.inventory_count_items where pallet_id='15000000-0000-0000-0000-000000000041'), 'contenido canónico');
select pg_temp.check_true(public.inventory_count_scan((select id from inventory_test_session),'TRZ15-SQL-A')='saved','escaneo guardado');
select pg_temp.check_true(public.inventory_count_scan((select id from inventory_test_session),'TRZ15-SQL-A')='duplicate','duplicado');
select pg_temp.check_true(public.inventory_count_scan((select id from inventory_test_session),'desconocido')='unknown','desconocido');
select pg_temp.expect_error($s$update public.inventory_count_items set scanned_at=null$s$,'42501');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"15000000-0000-0000-0000-000000000002","aal":"aal1"}',true);
select pg_temp.check_true((select count(*)=0 from public.inventory_count_sessions),'aislamiento empresa');
select pg_temp.expect_error($s$select public.inventory_count_scan((select id from inventory_test_session),'TRZ15-SQL-A')$s$,'P0002');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"15000000-0000-0000-0000-000000000003","aal":"aal1"}',true);
select pg_temp.expect_error($s$select public.inventory_count_start('DEP',null)$s$,'42501');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"15000000-0000-0000-0000-000000000004","aal":"aal1"}',true);
select pg_temp.expect_error($s$select public.inventory_count_start('DEP',null)$s$,'42501');
select pg_temp.expect_error($s$select public.inventory_count_scan((select id from inventory_test_session),'TRZ15-SQL-A')$s$,'42501');
select pg_temp.expect_error($s$select public.inventory_count_close((select id from inventory_test_session))$s$,'42501');
select pg_temp.check_true((select count(*)=0 from public.inventory_count_sessions),'MFA bloquea lectura');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"15000000-0000-0000-0000-000000000004","aal":"aal2"}',true);
select pg_temp.check_true(public.inventory_count_start('DEP',null) is not null,'MFA AAL2');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"15000000-0000-0000-0000-000000000001","aal":"aal1"}',true);
select pg_temp.check_true(public.inventory_count_close((select id from inventory_test_session))='closed','cierre');
select pg_temp.check_true((select count(*)=1 from public.inventory_count_items where session_id=(select id from inventory_test_session) and final_classification='matched'),'resultado coincidente');
select pg_temp.check_true((select count(*)=1 from public.inventory_count_items where session_id=(select id from inventory_test_session) and final_classification='pending'),'resultado pendiente');
select pg_temp.expect_error($s$select public.inventory_count_scan((select id from inventory_test_session),'TRZ15-SQL-B')$s$,'55000');
select pg_temp.check_true(public.inventory_count_close((select id from inventory_test_session))='already_closed','cierre idempotente');
reset role;
select pg_temp.check_true((select pallets is not distinct from (select jsonb_agg(to_jsonb(p) order by p.id) from public.pallets p where p.company_id='15000000-0000-0000-0000-000000000011')
  and batches is not distinct from (select jsonb_agg(to_jsonb(b) order by b.id) from public.batches b where b.company_id='15000000-0000-0000-0000-000000000011')
  and locations is not distinct from (select jsonb_agg(to_jsonb(l) order by l.id) from public.warehouse_locations l where l.company_id='15000000-0000-0000-0000-000000000011')
  and contents is not distinct from (select jsonb_agg(to_jsonb(i) order by i.id) from public.pallet_items i join public.pallets p on p.id=i.pallet_id where p.company_id='15000000-0000-0000-0000-000000000011')
  and events=(select count(*) from public.traceability_events)
  and movements=(select count(*) from public.movements) and orders=(select count(*) from public.dispatch_orders)
  and outbox=(select count(*) from public.erp_outbox_events) and stock=(select count(*) from public.erp_stock_balances)
  from inventory_operational_before), 'conteo no modifica operaciones, stock ni ERP');
update public.pallets set status='in_transit' where id='15000000-0000-0000-0000-000000000041';
set local role authenticated;
select pg_temp.check_true((select final_classification='matched' and snapshot->>'status'='in_warehouse' from public.inventory_count_items where session_id=(select id from inventory_test_session) and pallet_id='15000000-0000-0000-0000-000000000041'),'histórico no recalculado');
reset role;
rollback;
