begin;

create function pg_temp.check_usb3(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'USB3: %', label; end if;
end;
$$;
create function pg_temp.expect_error(command text, expected text) returns void language plpgsql as $$
begin
  begin execute command; exception when others then
    if sqlstate = expected then return; end if;
    raise;
  end;
  raise exception 'USB3: se esperaba %', expected;
end;
$$;
create function pg_temp.claim(actor integer, assurance text default 'aal1') returns text language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated',
    'sub', '0b300000-0000-0000-0000-00000000001' || actor, 'aal', assurance)::text, true);
$$;

insert into public.companies(id, name) values
 ('0b300000-0000-0000-0000-000000000001', 'USB3 A'),
 ('0b300000-0000-0000-0000-000000000002', 'USB3 B');
insert into auth.users(id, email) values
 ('0b300000-0000-0000-0000-000000000011', 'usb3-manager@example.invalid'),
 ('0b300000-0000-0000-0000-000000000012', 'usb3-operator@example.invalid'),
 ('0b300000-0000-0000-0000-000000000013', 'usb3-other@example.invalid');
insert into public.users(id, company_id, name, email, role) values
 ('0b300000-0000-0000-0000-000000000011','0b300000-0000-0000-0000-000000000001','Logística','usb3-manager@example.invalid','logistics_manager'),
 ('0b300000-0000-0000-0000-000000000012','0b300000-0000-0000-0000-000000000001','Depósito','usb3-operator@example.invalid','warehouse_operator'),
 ('0b300000-0000-0000-0000-000000000013','0b300000-0000-0000-0000-000000000002','Ajeno','usb3-other@example.invalid','logistics_manager');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
 ('0b300000-0000-0000-0000-000000000019','0b300000-0000-0000-0000-000000000011','totp','verified',now(),now());
insert into public.products(id, company_id, sku, name, unit_of_measure) values
 ('0b300000-0000-0000-0000-000000000021','0b300000-0000-0000-0000-000000000001','USB3-SKU','Producto A','unidades'),
 ('0b300000-0000-0000-0000-000000000022','0b300000-0000-0000-0000-000000000002','USB3-SKU','Producto B','unidades');
insert into public.batches(id, product_id, batch_number, quantity) values
 ('0b300000-0000-0000-0000-000000000031','0b300000-0000-0000-0000-000000000021','USB3-LOTE',100),
 ('0b300000-0000-0000-0000-000000000032','0b300000-0000-0000-0000-000000000022','USB3-LOTE',100);
insert into public.warehouses(company_id, code, name) values
 ('0b300000-0000-0000-0000-000000000001','USB3','Depósito local'),
 ('0b300000-0000-0000-0000-000000000002','USB3','Depósito local');
insert into public.pallets(id, company_id, batch_id, qr_code, warehouse_code, quantity) values
 ('0b300000-0000-0000-0000-000000000041','0b300000-0000-0000-0000-000000000001','0b300000-0000-0000-0000-000000000031','PAL-USB3-A','USB3',10),
 ('0b300000-0000-0000-0000-000000000042','0b300000-0000-0000-0000-000000000001','0b300000-0000-0000-0000-000000000031','PAL-USB3-B','USB3',10),
 ('0b300000-0000-0000-0000-000000000043','0b300000-0000-0000-0000-000000000002','0b300000-0000-0000-0000-000000000032','PAL-USB3-C','USB3',10);
set local role authenticated;
select pg_temp.claim(1);
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000041','000123','CODE_128')$q$, '42501');
select pg_temp.claim(1, 'aal2');
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000043','000123','CODE_128')$q$, 'P0002');
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000049','000123','CODE_128')$q$, 'P0002');
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000041',' PAL-USB3-B ','PDF_417')$q$, '23505');
select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000041',' 000123 ','CODE_128');
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000042',' 000123 ','EAN_8')$q$, '23505');
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000041','otra etiqueta',null)$q$, '23505');
select pg_temp.expect_error($q$update public.pallet_scan_codes set code_value = '123'$q$, '42501');
select pg_temp.check_usb3((select code_value=' 000123 ' and symbology='CODE_128' from public.pallet_scan_codes), 'valor y formato separados');
select pg_temp.check_usb3((select qr_code='PAL-USB3-A' from public.resolve_pallet_scan(' 000123 ')), 'resuelve valor exacto');
select pg_temp.check_usb3((select qr_code='PAL-USB3-A' from public.resolve_pallet_scan(E'\tPAL-USB3-A\n')), 'conserva QR histórico con espacios de lectura');
select pg_temp.check_usb3(not exists(select from public.resolve_pallet_scan('000123')), 'espacios significativos');
select pg_temp.check_usb3(not exists(select from public.resolve_pallet_scan(' 123 ')), 'ceros iniciales significativos');
select pg_temp.check_usb3(not exists(select from public.resolve_pallet_scan('USB3-SKU')), 'SKU no identifica pallet');
select pg_temp.check_usb3(not exists(select from public.resolve_pallet_scan('USB3-LOTE')), 'lote no identifica pallet');
select pg_temp.claim(1);
select pg_temp.check_usb3(not exists(select from public.resolve_pallet_scan(' 000123 ')), 'MFA protege resolución');
select pg_temp.check_usb3(not exists(select from public.pallet_scan_codes), 'MFA protege asociación');
select pg_temp.expect_error($q$select * from public.inventory_count_scan_result(null,' 000123 ')$q$, '42501');
select pg_temp.claim(3);
select pg_temp.check_usb3(not exists(select from public.resolve_pallet_scan(' 000123 ')), 'empresa ajena no resuelve');
select pg_temp.check_usb3(not exists(select from public.pallet_scan_codes), 'empresa ajena no lee asociaciones');
select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000043',' 000123 ',null);
select pg_temp.check_usb3((select qr_code='PAL-USB3-C' from public.resolve_pallet_scan(' 000123 ')), 'se permite el mismo valor en otra empresa');
select pg_temp.claim(2);
select pg_temp.expect_error($q$select public.associate_external_pallet_code('0b300000-0000-0000-0000-000000000042','otro',null)$q$, '42501');
select pg_temp.check_usb3((select qr_code='PAL-USB3-A' from public.get_pallet_scan_details(' 000123 ')), 'consulta sigue vinculada al QR canónico');
select set_config('test.usb3_inventory', public.inventory_count_start('USB3',null)::text,true);
select pg_temp.check_usb3((select outcome='saved' and scanned_pallet_id='0b300000-0000-0000-0000-000000000041'
  from public.inventory_count_scan_result(current_setting('test.usb3_inventory')::uuid,' 000123 ')), 'inventario devuelve la identidad guardada');
select pg_temp.check_usb3(public.inventory_count_scan(current_setting('test.usb3_inventory')::uuid,'PAL-USB3-A')='duplicate',
  'el QR y la etiqueta externa cuentan el mismo pallet');
reset role;
select set_config('request.jwt.claims', '', true);
select pg_temp.expect_error($q$insert into public.pallets(company_id,batch_id,qr_code,warehouse_code,quantity)
values ('0b300000-0000-0000-0000-000000000001','0b300000-0000-0000-0000-000000000031','000123','USB3',1)$q$, '23505');
select pg_temp.check_usb3((select count(*)=2 and count(changed_by)=2 and bool_and(operation = 'INSERT') from public.pallet_scan_code_audit where company_id in (
  '0b300000-0000-0000-0000-000000000001', '0b300000-0000-0000-0000-000000000002')), 'auditoría de las únicas altas confirmadas');
select pg_temp.check_usb3(not has_function_privilege('anon', 'public.resolve_pallet_scan(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.pallet_scan_canonical_code(uuid,text)', 'EXECUTE'),
  'la API no expone acceso anónimo ni resolución arbitraria por empresa');
update public.pallet_scan_codes set code_value='000124', symbology='QR'
where pallet_id='0b300000-0000-0000-0000-000000000043' and kind='external';
delete from public.pallets where id='0b300000-0000-0000-0000-000000000043';
select pg_temp.check_usb3(exists(select from public.pallet_scan_code_audit where pallet_id='0b300000-0000-0000-0000-000000000043'
  and operation='UPDATE' and previous_code_value=' 000123 ' and code_value='000124'), 'audita corrección administrativa');
select pg_temp.check_usb3(exists(select from public.pallet_scan_code_audit where pallet_id='0b300000-0000-0000-0000-000000000043'
  and operation='DELETE' and code_value='000124'), 'conserva historial tras borrar el pallet');
rollback;
