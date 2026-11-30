-- Local isolated database only; all fixtures roll back.
begin;
create function pg_temp.ok(v boolean, message text) returns void language plpgsql as $$
begin if v is not true then raise exception 'TRZ-67: %', message; end if; end $$;
create function pg_temp.err(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement; exception when others then
    if sqlstate = expected then return; end if;
    raise exception 'Expected %, got %: %', expected, sqlstate, sqlerrm;
  end;
  raise exception 'Expected %', expected;
end $$;
insert into auth.users(id,email) values
 ('67000000-0000-0000-0000-000000000001','capacity-manager@test.local'),
 ('67000000-0000-0000-0000-000000000002','capacity-operator@test.local'),
 ('67000000-0000-0000-0000-000000000003','capacity-other@test.local'),
 ('67000000-0000-0000-0000-000000000004','capacity-revoked@test.local');
insert into public.companies(id,name) values ('67000000-0000-0000-0000-000000000011','Capacity A'),('67000000-0000-0000-0000-000000000012','Capacity B');
insert into public.users(id,company_id,name,email,role,revoked_at) values
 ('67000000-0000-0000-0000-000000000001','67000000-0000-0000-0000-000000000011','Manager','capacity-manager@test.local','logistics_manager',null),
 ('67000000-0000-0000-0000-000000000002','67000000-0000-0000-0000-000000000011','Operator','capacity-operator@test.local','warehouse_operator',null),
 ('67000000-0000-0000-0000-000000000003','67000000-0000-0000-0000-000000000012','Other','capacity-other@test.local','logistics_manager',null),
 ('67000000-0000-0000-0000-000000000004','67000000-0000-0000-0000-000000000011','Revoked','capacity-revoked@test.local','logistics_manager',now());
insert into public.warehouses(company_id,code,name,layout,source_system,external_id) values
 ('67000000-0000-0000-0000-000000000011','CAP','Cap','[{"label":"Sector"}]','trazflow',null),
 ('67000000-0000-0000-0000-000000000011','ERP','ERP','[{"label":"Sector"}]','erp','capacity-erp');
insert into public.warehouse_locations(id,company_id,warehouse_code,code,aisle) values
 ('67000000-0000-0000-0000-000000000101','67000000-0000-0000-0000-000000000011','CAP','OLD','A');
insert into public.products(id,company_id,sku,name,unit_of_measure) values
 ('67000000-0000-0000-0000-000000000201','67000000-0000-0000-0000-000000000011','CAPACITY-TEST','Capacity fixture','unidades');
insert into public.batches(id,product_id,batch_number,quantity) values
 ('67000000-0000-0000-0000-000000000301','67000000-0000-0000-0000-000000000201','CAPACITY-LOT',10);
insert into public.pallets(id,company_id,batch_id,status,warehouse_code,current_location) values
 ('67000000-0000-0000-0000-000000000401','67000000-0000-0000-0000-000000000011','67000000-0000-0000-0000-000000000301','in_warehouse','CAP','Deposito'),
 ('67000000-0000-0000-0000-000000000402','67000000-0000-0000-0000-000000000011','67000000-0000-0000-0000-000000000301','assigned','CAP','Deposito'),
 ('67000000-0000-0000-0000-000000000403','67000000-0000-0000-0000-000000000011','67000000-0000-0000-0000-000000000301','in_warehouse','CAP','Deposito');
select pg_temp.ok(not has_column_privilege('authenticated','public.warehouse_locations','capacity','INSERT') and not has_column_privilege('authenticated','public.warehouse_locations','capacity','UPDATE'), 'no direct capacity write');
select pg_temp.ok(not has_function_privilege('anon','public.update_location_capacity(uuid,integer,integer)','EXECUTE'), 'anon cannot execute');
select pg_temp.ok(not has_function_privilege('public','public.update_location_capacity(uuid,integer,integer)','EXECUTE'), 'public cannot execute');
select pg_temp.ok(not has_function_privilege('public','public.create_location_with_capacity(text,text,text,text,text,text,integer)','EXECUTE'), 'public cannot create with capacity');
select pg_temp.ok(not has_function_privilege('public','public.generate_warehouse_locations(text,jsonb,jsonb)','EXECUTE'), 'public cannot generate locations');
select pg_temp.ok(not has_table_privilege('authenticated','public.warehouse_locations','UPDATE') and not has_column_privilege('authenticated','public.warehouse_locations','code','UPDATE') and not has_column_privilege('authenticated','public.warehouse_locations','aisle','UPDATE') and not has_column_privilege('authenticated','public.warehouse_locations','company_id','UPDATE'), 'other columns protected');
set local role authenticated;
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000001',true);
select public.update_location_capacity('67000000-0000-0000-0000-000000000101',5,null);
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000002',true);
select public.assign_pallet_location('67000000-0000-0000-0000-000000000401','67000000-0000-0000-0000-000000000101',null);
select public.assign_pallet_location('67000000-0000-0000-0000-000000000402','67000000-0000-0000-0000-000000000101',null);
select public.assign_pallet_location('67000000-0000-0000-0000-000000000403','67000000-0000-0000-0000-000000000101',null);
reset role;
create temporary table trz67_before_pallets as select * from public.pallets where id in ('67000000-0000-0000-0000-000000000401','67000000-0000-0000-0000-000000000402','67000000-0000-0000-0000-000000000403');
create temporary table trz67_before_events as select * from public.traceability_events where pallet_id in (select id from trz67_before_pallets);
create temporary table trz67_before_movements as select * from public.movements where pallet_id in (select id from trz67_before_pallets);
select pg_temp.ok((select count(*)=3 from trz67_before_pallets where current_location_id='67000000-0000-0000-0000-000000000101' and status in ('in_warehouse','assigned')), 'three pallets physically assigned');
select pg_temp.ok((select count(*)=3 from trz67_before_events where event_type='location_assigned') and (select count(*)=3 from trz67_before_movements), 'assignment history recorded');
set local role authenticated;
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000001',true);
select public.update_location_capacity('67000000-0000-0000-0000-000000000101',2,5);
select pg_temp.ok((select capacity=2 from public.warehouse_locations where id='67000000-0000-0000-0000-000000000101'), 'capacity reduced below occupancy');
select public.update_location_capacity('67000000-0000-0000-0000-000000000101',null,2);
select pg_temp.ok((select capacity is null from public.warehouse_locations where id='67000000-0000-0000-0000-000000000101'), 'capacity cleared');
reset role;
select pg_temp.ok(not exists ((select * from trz67_before_pallets except select * from public.pallets where id in (select id from trz67_before_pallets)) union all (select * from public.pallets where id in (select id from trz67_before_pallets) except select * from trz67_before_pallets)), 'pallet records unchanged');
select pg_temp.ok(not exists ((select * from trz67_before_events except select * from public.traceability_events where pallet_id in (select id from trz67_before_pallets)) union all (select * from public.traceability_events where pallet_id in (select id from trz67_before_pallets) except select * from trz67_before_events)), 'traceability unchanged');
select pg_temp.ok(not exists ((select * from trz67_before_movements except select * from public.movements where pallet_id in (select id from trz67_before_pallets)) union all (select * from public.movements where pallet_id in (select id from trz67_before_pallets) except select * from trz67_before_movements)), 'movements unchanged');
set local role authenticated;
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000001',true);
select pg_temp.ok((select capacity is null from public.warehouse_locations where code='OLD'), 'existing capacity null');
select public.update_location_capacity('67000000-0000-0000-0000-000000000101',4,null);
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000101',5,null)$s$,'40001');
select public.update_location_capacity('67000000-0000-0000-0000-000000000101',null,4);
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000101',0,null)$s$,'23514');
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000101',-1,null)$s$,'23514');
select public.create_location_with_capacity('ERP','ERP-LOC','A',null,null,null,3);
select pg_temp.ok((select capacity=3 from public.warehouse_locations where code='ERP-LOC'), 'ERP capacity');
select pg_temp.err($s$update public.warehouse_locations set capacity=2 where code='OLD'$s$,'42501');
select pg_temp.err($s$update public.warehouse_locations set code='NEW' where code='OLD'$s$,'42501');
select pg_temp.err($s$insert into public.warehouse_locations(company_id,warehouse_code,code,aisle,capacity) values ('67000000-0000-0000-0000-000000000011','CAP','DIRECT','D',2)$s$,'42501');
select pg_temp.ok((select created=1 and skipped=1 from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"NEW","aisle":"B","capacity":2},{"code":"DUP","aisle":"A","capacity":2}]')), 'generator with capacity');
select pg_temp.ok((select capacity=2 from public.warehouse_locations where code='NEW') and (select capacity is null from public.warehouse_locations where code='OLD'), 'duplicates preserved');
select pg_temp.ok((select created=1 from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"LEGACY","aisle":"C"}]')), 'legacy signature');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"ATOMIC","aisle":"D","capacity":2},{"code":"BAD","aisle":"E","capacity":0}]')$s$,'22023');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"A1","aisle":"D","capacity":2},{"code":"A2","aisle":"E","capacity":3}]')$s$,'22023');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"A1","aisle":"D","capacity":"2"}]')$s$,'22023');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"A1","aisle":"D","capacity":-1}]')$s$,'22023');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"A1","aisle":"D","capacity":1.5}]')$s$,'22023');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"A1","aisle":"D","capacity":2147483648}]')$s$,'22023');
select pg_temp.ok(not exists(select 1 from public.warehouse_locations where code='ATOMIC'), 'invalid batch atomic');
select pg_temp.ok((select created=2000 from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]',
  (select jsonb_agg(jsonb_build_object('code','BATCH-'||n,'aisle',n::text,'capacity',3)) from generate_series(1,2000) n))), '2000 locations with capacity');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]',
  (select jsonb_agg(jsonb_build_object('code','LIMIT-'||n,'aisle',n::text,'capacity',3)) from generate_series(1,2001) n))$s$,'22023');
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000002',true);
insert into public.warehouse_locations(company_id,warehouse_code,code,aisle) values ('67000000-0000-0000-0000-000000000011','CAP','OP','O');
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000101',2,null)$s$,'42501');
select pg_temp.err($s$select public.create_location_with_capacity('CAP','NO','N',null,null,null,2)$s$,'42501');
select pg_temp.err($s$select * from public.generate_warehouse_locations('CAP','[{"label":"Sector"}]','[{"code":"NO-GEN","aisle":"Q","capacity":2}]')$s$,'42501');
select pg_temp.err($s$insert into public.warehouse_locations(company_id,warehouse_code,code,aisle,capacity) values ('67000000-0000-0000-0000-000000000011','CAP','DENIED','D',2)$s$,'42501');
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000003',true);
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000101',2,null)$s$,'PT404');
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000999',2,null)$s$,'PT404');
select set_config('request.jwt.claim.sub','67000000-0000-0000-0000-000000000004',true);
select pg_temp.err($s$select public.update_location_capacity('67000000-0000-0000-0000-000000000101',2,null)$s$,'42501');
select pg_temp.err($s$select public.create_location_with_capacity('CAP','DENIED','D',null,null,null,2)$s$,'42501');
rollback;
