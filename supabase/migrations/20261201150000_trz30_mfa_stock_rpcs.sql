-- TRZ-30 etapa 2.3.2 A. Definiciones efectivas de la rama base; se agrega
-- únicamente el control MFA a las RPC humanas de inventario y stock.
-- CREATE OR REPLACE conserva propietarios, firmas y grants existentes.

CREATE OR REPLACE FUNCTION public.get_lot_traceability(p_batch_number text)
 RETURNS TABLE(batch_id uuid, batch_number text, expiration_date date, batch_quantity integer, product_id uuid, product_name text, product_sku text, product_unit_of_measure text, pallet_id uuid, pallet_qr_code text, pallet_status pallet_status, pallet_current_location text, pallet_quantity numeric, movement_id uuid, movement_order_id uuid, movement_origin_location text, movement_destination_location text, movement_resulting_status pallet_status, movement_created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or auth_role() is distinct from 'logistics_manager' then
    return;
  end if;

  if p_batch_number is null
     or btrim(p_batch_number) = ''
     or length(btrim(p_batch_number)) > 512 then
    return;
  end if;

  return query
  select
    batch.id,
    batch.batch_number,
    batch.expiration_date,
    batch.quantity,
    product.id,
    product.name,
    product.sku,
    product.unit_of_measure,
    pallet.id,
    pallet.qr_code,
    pallet.status,
    pallet.current_location,
    content.quantity,
    movement.id,
    movement.order_id,
    movement.origin_location,
    movement.destination_location,
    movement.resulting_status,
    movement.created_at
  from batches batch
  join products product on product.id = batch.product_id
  left join public.pallet_contents content on content.batch_id = batch.id and content.company_id = product.company_id
  left join pallets pallet on pallet.id = content.pallet_id
  left join movements movement on movement.pallet_id = pallet.id
  where batch.batch_number = btrim(p_batch_number)
    and product.company_id = auth_company_id()
  order by pallet.qr_code, movement.created_at, movement.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_pallet_location(p_pallet_id uuid, p_location_id uuid, p_expected_location_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_company uuid := public.auth_company_id();
  target public.pallets%rowtype;
  destination public.warehouse_locations%rowtype;
  kind public.event_type;
  actor_name text;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or caller_company is null
     or public.auth_role() is distinct from 'warehouse_operator' then
    raise exception 'Solo un operador de deposito activo puede registrar movimientos.' using errcode = '42501';
  end if;
  select * into target from public.pallets
    where id = p_pallet_id and company_id = caller_company for update;
  if not found then
    raise exception 'El pallet no existe o no pertenece a tu empresa.' using errcode = 'P0002';
  end if;
  select * into destination from public.warehouse_locations
    where id = p_location_id and company_id = caller_company;
  if not found then
    raise exception 'La ubicacion no existe o no pertenece a tu empresa.' using errcode = 'P0002';
  end if;
  if target.status not in ('in_warehouse', 'assigned') then
    raise exception 'El pallet ya no esta en deposito; no puede recibir una ubicacion fisica.' using errcode = '23514';
  end if;
  if target.warehouse_code is distinct from destination.warehouse_code then
    raise exception 'La ubicacion es del deposito % y el pallet esta en %. Mover pallets entre depositos no esta disponible.',
      destination.warehouse_code, target.warehouse_code using errcode = 'TF113';
  end if;
  if target.current_location_id is distinct from p_expected_location_id then
    raise exception 'La ubicacion cambio mientras operabas. Actualiza la pantalla e intenta nuevamente.' using errcode = '40001';
  end if;
  if target.current_location_id = destination.id then
    raise exception 'El pallet ya esta en esa ubicacion.' using errcode = '23514';
  end if;
  kind := case when target.current_location_id is null
    then 'location_assigned'::public.event_type else 'location_changed'::public.event_type end;
  select name into actor_name from public.users where id = auth.uid();
  update public.pallets set current_location_id = destination.id,
    current_location = destination.warehouse_code || ' / ' || destination.code
    where id = target.id;
  insert into public.movements (pallet_id, origin_location, destination_location, resulting_status, user_id)
    values (target.id, target.current_location, destination.warehouse_code || ' / ' || destination.code, target.status, auth.uid());
  insert into public.traceability_events (company_id, pallet_id, event_type, user_id, details)
    values (caller_company, target.id, kind, auth.uid(), jsonb_build_object(
      'previous_location_id', target.current_location_id, 'new_location_id', destination.id,
      'previous_location', target.current_location, 'new_location', destination.warehouse_code || ' / ' || destination.code,
      'location_code', destination.code, 'warehouse_code', destination.warehouse_code,
      'user_name', actor_name));
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_apply_products(p_run_id uuid, p_records jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  counters jsonb := '{"received":0,"created":0,"updated":0,"unchanged":0,"failed":0}';
  errors jsonb := '[]';
  seen text[] := '{}';
  rec jsonb;
  ext text;
  existing public.products;
  v_sku text;
  v_name text;
  v_unit text;
  v_uom text;
  v_active boolean;
  outcome text;
  err_message text;
  err_constraint text;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  if jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'Se esperaba una lista de productos.' using errcode = '22023';
  end if;

  for rec in select value from jsonb_array_elements(p_records) loop
    counters := public.erp_sync_bump(counters, 'received');
    ext := nullif(btrim(rec->>'externalId'), '');
    begin
      if ext is null then raise exception 'El producto no trae externalId.'; end if;
      if ext = any(seen) then raise exception 'El externalId viene repetido en la respuesta del ERP.'; end if;
      seen := seen || ext;
      v_sku := nullif(btrim(rec->>'sku'), '');
      v_name := nullif(btrim(rec->>'name'), '');
      v_unit := rec->>'unit';
      v_uom := nullif(btrim(rec->>'uom'), '');
      v_active := coalesce((rec->>'active')::boolean, true);
      if v_sku is null or v_name is null then raise exception 'El producto no trae sku o nombre.'; end if;
      if v_unit is null then
        raise exception 'La unidad "%" del ERP no tiene equivalente en TrazFlow.', rec->>'uom';
      end if;

      select * into existing from public.products
        where company_id = run.company_id and external_id = ext for update;
      if not found then
        insert into public.products (company_id, sku, name, unit_of_measure, external_uom, external_id, source_system, synced_at, external_active)
        values (run.company_id, v_sku, v_name, v_unit, v_uom, ext, 'erp', now(), v_active);
        outcome := 'created';
      elsif (existing.sku, existing.name, existing.unit_of_measure, existing.external_uom, existing.external_active)
            is distinct from (v_sku, v_name, v_unit, v_uom, v_active) then
        update public.products
        set sku = v_sku, name = v_name, unit_of_measure = v_unit, external_uom = v_uom,
            external_active = v_active, synced_at = now()
        where id = existing.id;
        outcome := 'updated';
      else
        update public.products set synced_at = now() where id = existing.id;
        outcome := 'unchanged';
      end if;
      counters := public.erp_sync_bump(counters, outcome);
    exception when others then
      get stacked diagnostics err_message = message_text, err_constraint = constraint_name;
      counters := public.erp_sync_bump(counters, 'failed');
      errors := errors || public.erp_sync_error('products', ext, err_message, err_constraint);
    end;
  end loop;

  perform public.erp_sync_save(run.id, 'products', counters, errors);
  return counters;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_apply_lots(p_run_id uuid, p_records jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  counters jsonb := '{"received":0,"created":0,"updated":0,"unchanged":0,"failed":0}';
  errors jsonb := '[]';
  seen text[] := '{}';
  rec jsonb;
  ext text;
  existing public.batches;
  v_product_id uuid;
  v_number text;
  v_expiration date;
  v_active boolean;
  outcome text;
  err_message text;
  err_constraint text;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  if jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'Se esperaba una lista de lotes.' using errcode = '22023';
  end if;

  for rec in select value from jsonb_array_elements(p_records) loop
    counters := public.erp_sync_bump(counters, 'received');
    ext := nullif(btrim(rec->>'externalId'), '');
    begin
      if ext is null then raise exception 'El lote no trae externalId.'; end if;
      if ext = any(seen) then raise exception 'El externalId viene repetido en la respuesta del ERP.'; end if;
      seen := seen || ext;
      v_number := nullif(btrim(rec->>'lotNumber'), '');
      if v_number is null or length(v_number) > 512 then raise exception 'El número de lote falta o es demasiado largo.'; end if;
      if rec->>'expirationDate' is not null and rec->>'expirationDate' !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'La fecha de vencimiento "%" no es YYYY-MM-DD.', rec->>'expirationDate';
      end if;
      v_expiration := (rec->>'expirationDate')::date;
      v_active := coalesce((rec->>'active')::boolean, true);

      select id into v_product_id from public.products
        where company_id = run.company_id and external_id = nullif(btrim(rec->>'productExternalId'), '');
      if not found then
        raise exception 'El producto % del lote no está sincronizado en TrazFlow.', coalesce(rec->>'productExternalId', '(vacío)');
      end if;

      select * into existing from public.batches
        where company_id = run.company_id and external_id = ext for update;
      if not found then
        insert into public.batches (product_id, batch_number, expiration_date, quantity, external_id, source_system, synced_at, external_active)
        values (v_product_id, v_number, v_expiration, 0, ext, 'erp', now(), v_active);
        outcome := 'created';
      elsif existing.product_id <> v_product_id then
        raise exception 'El lote ya está asociado a otro producto en TrazFlow; no se reasigna.';
      elsif (existing.batch_number, existing.expiration_date, existing.external_active)
            is distinct from (v_number, v_expiration, v_active) then
        update public.batches
        set batch_number = v_number, expiration_date = v_expiration, external_active = v_active, synced_at = now()
        where id = existing.id;
        outcome := 'updated';
      else
        update public.batches set synced_at = now() where id = existing.id;
        outcome := 'unchanged';
      end if;
      counters := public.erp_sync_bump(counters, outcome);
    exception when others then
      get stacked diagnostics err_message = message_text, err_constraint = constraint_name;
      counters := public.erp_sync_bump(counters, 'failed');
      errors := errors || public.erp_sync_error('lots', ext, err_message, err_constraint);
    end;
  end loop;

  perform public.erp_sync_save(run.id, 'lots', counters, errors);
  return counters;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_apply_stock(p_run_id uuid, p_records jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  counters jsonb := '{"received":0,"created":0,"updated":0,"unchanged":0,"failed":0,"absent":0}';
  errors jsonb := '[]';
  seen text[] := '{}';
  -- Un registro que falla no actualiza su saldo (ni su synced_at) y, como su clave está en `present`,
  -- tampoco se pone en 0 como ausente.
  present text[];
  rec jsonb;
  ext text;
  existing public.erp_stock_balances;
  v_lot_ext text;
  v_warehouse_ext text;
  v_batch_id uuid;
  v_product_ext text;
  v_product_unit text;
  v_warehouse_code text;
  v_quantity numeric;
  v_uom text;
  v_problem text;
  v_absent integer;
  outcome text;
  err_message text;
  err_constraint text;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  if jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'Se esperaba la lista de saldos de stock.' using errcode = '22023';
  end if;

  -- Claves (lote@depósito) presentes en esta foto, calculadas antes de procesar: un registro que falla no
  -- cuenta como desaparecido.
  select coalesce(array_agg(key), '{}') into present
  from (
    select btrim(value->>'lotExternalId') || '@' || btrim(value->>'warehouseExternalId') as key
    from jsonb_array_elements(p_records)
  ) keys
  where key is not null;

  for rec in select value from jsonb_array_elements(p_records) loop
    counters := public.erp_sync_bump(counters, 'received');
    v_lot_ext := nullif(btrim(rec->>'lotExternalId'), '');
    v_warehouse_ext := nullif(btrim(rec->>'warehouseExternalId'), '');
    ext := v_lot_ext || '@' || v_warehouse_ext;
    begin
      if v_lot_ext is null then
        raise exception 'El saldo del producto % no tiene lote: TrazFlow necesita un lote para armar pallets.', coalesce(rec->>'productExternalId', '(vacío)');
      end if;
      if v_warehouse_ext is null then raise exception 'El saldo no trae depósito.'; end if;
      if ext = any(seen) then raise exception 'El saldo viene repetido en la respuesta del ERP.'; end if;
      seen := seen || ext;
      if jsonb_typeof(rec->'quantity') is distinct from 'number' then raise exception 'La cantidad no es un número.'; end if;
      v_quantity := (rec->>'quantity')::numeric;
      v_uom := left(nullif(btrim(rec->>'uom'), ''), 60);

      select batch.id, product.external_id, product.unit_of_measure
        into v_batch_id, v_product_ext, v_product_unit
      from public.batches batch
      join public.products product on product.id = batch.product_id
      where batch.company_id = run.company_id and batch.external_id = v_lot_ext;
      if not found then raise exception 'El lote % no está sincronizado en TrazFlow.', v_lot_ext; end if;
      if v_product_ext is distinct from nullif(btrim(rec->>'productExternalId'), '') then
        raise exception 'El lote % no corresponde al producto %.', v_lot_ext, coalesce(rec->>'productExternalId', '(vacío)');
      end if;
      if rec->>'unit' is null then
        raise exception 'La unidad "%" del ERP no tiene equivalente en TrazFlow.', rec->>'uom';
      end if;
      if rec->>'unit' <> v_product_unit then
        raise exception 'El saldo viene en "%" pero el producto se mide en %.', rec->>'uom', v_product_unit;
      end if;
      v_problem := public.erp_sync_quantity_problem(v_quantity, v_product_unit, true);
      if v_problem is not null then raise exception '%', v_problem; end if;

      select warehouse_code into v_warehouse_code from public.erp_warehouse_mappings
        where company_id = run.company_id and external_warehouse_id = v_warehouse_ext;
      if not found then
        raise exception 'El depósito "%" del ERP no está en su lista de depósitos (o no se pudo importar): revisá los errores de Depósitos.', v_warehouse_ext;
      end if;

      select * into existing from public.erp_stock_balances
        where company_id = run.company_id and batch_id = v_batch_id and external_warehouse_id = v_warehouse_ext
        for update;
      if not found then
        insert into public.erp_stock_balances
          (company_id, batch_id, external_warehouse_id, warehouse_code, quantity, external_uom, synced_at, quantity_changed_at)
        values (run.company_id, v_batch_id, v_warehouse_ext, v_warehouse_code, v_quantity, v_uom, now(), now());
        outcome := 'created';
      elsif (existing.quantity, existing.warehouse_code, existing.external_uom)
            is distinct from (v_quantity, v_warehouse_code, v_uom) then
        update public.erp_stock_balances
        set quantity = v_quantity,
            warehouse_code = v_warehouse_code,
            external_uom = v_uom,
            synced_at = now(),
            quantity_changed_at = case when existing.quantity <> v_quantity then now() else existing.quantity_changed_at end
        where company_id = existing.company_id and batch_id = existing.batch_id
          and external_warehouse_id = existing.external_warehouse_id;
        outcome := 'updated';
      else
        update public.erp_stock_balances set synced_at = now()
        where company_id = existing.company_id and batch_id = existing.batch_id
          and external_warehouse_id = existing.external_warehouse_id;
        outcome := 'unchanged';
      end if;
      counters := public.erp_sync_bump(counters, outcome);
    exception when others then
      get stacked diagnostics err_message = message_text, err_constraint = constraint_name;
      counters := public.erp_sync_bump(counters, 'failed');
      errors := errors || public.erp_sync_error('stock', ext, err_message, err_constraint);
    end;
  end loop;

  -- Saldos que ya no vienen del ERP: quedan en 0 (no se borran) y se marcan sincronizados.
  with absent as (
    update public.erp_stock_balances balance
    set quantity = 0,
        synced_at = now(),
        quantity_changed_at = case when balance.quantity <> 0 then now() else balance.quantity_changed_at end
    from public.batches batch
    where batch.id = balance.batch_id
      and balance.company_id = run.company_id
      and not ((batch.external_id || '@' || balance.external_warehouse_id) = any(present))
    returning 1
  )
  select count(*) into v_absent from absent;
  counters := jsonb_set(counters, '{absent}', to_jsonb(v_absent));

  perform public.erp_sync_save(run.id, 'stock', counters, errors);
  return counters;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_stock_overview()
 RETURNS TABLE(batch_id uuid, batch_number text, expiration_date date, lot_active boolean, product_id uuid, product_name text, product_sku text, unit_of_measure text, product_active boolean, warehouse_code text, erp_quantity numeric, built numeric, dispatched_pending numeric, available numeric, oldest_synced_at timestamp with time zone, document_label text, awaiting_quantity numeric, awaiting_references text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null
     or public.auth_role() is null
     or public.auth_role() not in ('logistics_manager', 'warehouse_operator') then
    raise exception 'Solo logística y depósito pueden consultar el stock del ERP.' using errcode = '42501';
  end if;

  return query
  with balances as (
    select stock.batch_id, stock.warehouse_code, sum(stock.quantity) as quantity, min(stock.synced_at) as oldest_synced_at
    from public.erp_stock_balances stock
    join public.erp_warehouse_mappings mapping
      on mapping.company_id = stock.company_id and mapping.external_warehouse_id = stock.external_warehouse_id
      and mapping.warehouse_code = stock.warehouse_code
    where stock.company_id = v_company
    group by stock.batch_id, stock.warehouse_code
  ),
  pallet_usage as (
    select
      u.batch_id, u.warehouse_code,
      coalesce(sum(u.quantity) filter (where u.phase = 'in_warehouse'), 0) as built,
      coalesce(sum(u.quantity) filter (where u.counts and u.phase <> 'in_warehouse'), 0) as dispatched_pending,
      coalesce(sum(u.quantity) filter (where u.counts), 0) as used,
      coalesce(sum(u.quantity) filter (where u.phase in ('report_pending', 'document_pending')), 0) as awaiting_quantity,
      bool_or(u.phase = 'document_problem') as has_problem,
      bool_or(u.phase in ('report_pending', 'document_pending')) as has_awaiting,
      bool_or(u.phase = 'confirmed_unsynced') as has_unsynced,
      array_remove(array_agg(distinct u.erp_reference) filter (where u.phase = 'document_pending'), null) as refs
    from public.erp_pallet_stock_usage(v_company, null, null) u
    group by u.batch_id, u.warehouse_code
  )
  select
    batch.id, batch.batch_number, batch.expiration_date, coalesce(batch.external_active, true),
    product.id, product.name, product.sku, product.unit_of_measure, coalesce(product.external_active, true),
    balances.warehouse_code, balances.quantity,
    coalesce(pallet_usage.built, 0), coalesce(pallet_usage.dispatched_pending, 0),
    balances.quantity - coalesce(pallet_usage.used, 0),
    balances.oldest_synced_at,
    case
      when pallet_usage.has_problem then 'document_problem'
      when pallet_usage.has_awaiting then 'awaiting_document'
      when pallet_usage.has_unsynced then 'confirmed_unsynced'
    end,
    coalesce(pallet_usage.awaiting_quantity, 0),
    coalesce(pallet_usage.refs, '{}')
  from balances
  join public.batches batch on batch.id = balances.batch_id
  join public.products product on product.id = batch.product_id
  left join pallet_usage on pallet_usage.batch_id = balances.batch_id and pallet_usage.warehouse_code = balances.warehouse_code
  order by product.name, batch.expiration_date nulls last, batch.batch_number, balances.warehouse_code;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_set_batch_picking_policy(p_company_id uuid, p_policy text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if p_company_id is null or p_policy is null or p_policy not in ('fifo', 'lifo', 'expiry') then
    raise exception 'Política de salida inválida: %.', coalesce(p_policy, '(vacía)') using errcode = '22023';
  end if;
  if (select auth.role()) is distinct from 'service_role' and (
       auth.uid() is null
       or public.auth_role() is distinct from 'logistics_manager'
       or public.auth_company_id() is distinct from p_company_id) then
    raise exception 'Solo logística de la empresa puede guardar la política del ERP.' using errcode = '42501';
  end if;

  insert into public.erp_company_settings (company_id, batch_picking_policy, batch_picking_policy_synced_at, updated_at)
  values (p_company_id, p_policy, now(), now())
  on conflict (company_id) do update
    set batch_picking_policy = excluded.batch_picking_policy,
        batch_picking_policy_synced_at = excluded.batch_picking_policy_synced_at,
        updated_at = now();
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_erp_stock_entry(p_batch_id uuid, p_warehouse_code text, p_entry_type text, p_quantity numeric, p_reason text)
 RETURNS TABLE(outcome text, event_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
  v_lot record;
  v_warehouse text;
  v_id uuid := gen_random_uuid();
  v_key text;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or public.auth_role() is null
     or public.auth_role() not in ('logistics_manager', 'warehouse_operator') then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  if p_entry_type is null or p_entry_type not in ('receipt', 'issue')
     or p_quantity is null or p_quantity <= 0
     or length(btrim(coalesce(p_reason, ''))) not between 1 and 200
     or length(btrim(coalesce(p_warehouse_code, ''))) = 0 then
    return query select 'invalid_input'::text, null::uuid;
    return;
  end if;

  select batch.external_id as lot_ext, product.external_id as product_ext,
         coalesce(product.external_uom, public.erp_outbox_default_uom(product.unit_of_measure)) as uom
    into v_lot
  from public.batches batch
  join public.products product on product.id = batch.product_id
  where batch.id = p_batch_id and batch.company_id = v_company and batch.source_system = 'erp'
    and batch.external_id is not null and product.external_id is not null;
  if not found then
    return query select 'lot_not_found'::text, null::uuid;
    return;
  end if;

  -- Depósito del ERP: el que tiene saldo de ese lote en ese depósito de TrazFlow; si no, el primero vinculado.
  select stock.external_warehouse_id into v_warehouse
  from public.erp_stock_balances stock
  join public.erp_warehouse_mappings mapping
    on mapping.company_id = stock.company_id and mapping.external_warehouse_id = stock.external_warehouse_id
    and mapping.warehouse_code = stock.warehouse_code
  where stock.company_id = v_company and stock.batch_id = p_batch_id and stock.warehouse_code = btrim(p_warehouse_code)
  order by stock.quantity desc, stock.external_warehouse_id
  limit 1;
  if v_warehouse is null then
    select mapping.external_warehouse_id into v_warehouse
    from public.erp_warehouse_mappings mapping
    where mapping.company_id = v_company and mapping.warehouse_code = btrim(p_warehouse_code)
    order by mapping.external_warehouse_id
    limit 1;
  end if;
  if v_warehouse is null then
    return query select 'warehouse_not_mapped'::text, null::uuid;
    return;
  end if;

  v_key := 'stock-entry:' || v_id::text;
  insert into public.erp_outbox_events (id, company_id, event_type, aggregate_id, idempotency_key, payload, created_by)
  values (
    v_id, v_company, 'stock_entry_requested', v_id, v_key,
    jsonb_build_object(
      'contractVersion', 1,
      'idempotencyKey', v_key,
      'entryType', p_entry_type,
      'productExternalId', v_lot.product_ext,
      'lotExternalId', v_lot.lot_ext,
      'warehouseExternalId', v_warehouse,
      'quantity', p_quantity,
      'uom', v_lot.uom,
      'reason', btrim(p_reason),
      'requestedAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'requestedBy', jsonb_build_object('id', auth.uid(), 'name', (select u.name from public.users u where u.id = auth.uid()))
    ),
    auth.uid()
  );
  return query select 'requested'::text, v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_stock_rows(p_request_id uuid, p_mode text, p_dry_run boolean, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid;
  v_user_name text;
  v_item jsonb;
  v_results jsonb := '[]'::jsonb;
  v_row integer;
  v_sku text; v_lot text; v_warehouse text; v_unit text; v_name text;
  v_expiration date; v_quantity numeric;
  v_product public.products%rowtype;
  v_batch public.batches%rowtype;
  v_external_warehouse text;
  v_status text;
  v_id uuid;
  v_key text;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  select u.company_id, u.name into v_company, v_user_name from public.users u
  where u.id = auth.uid() and u.role = 'logistics_manager' and u.revoked_at is null;
  if v_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('erp', 'manual') or p_dry_run is null
     or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500
     or (not p_dry_run and p_request_id is null) then
    raise exception 'Solicitud de importación inválida' using errcode = '22023';
  end if;
  -- Dos importaciones de la misma empresa a la vez no pueden ver cada una libre el mismo lote.
  if not p_dry_run then perform pg_advisory_xact_lock(hashtextextended('stock_import:' || v_company::text, 0)); end if;

  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_row := null;
    begin
      v_row := (v_item->>'row')::integer;
      v_sku := btrim(v_item->>'sku'); v_lot := btrim(v_item->>'lot'); v_warehouse := btrim(v_item->>'warehouse');
      v_unit := v_item->>'unit'; v_name := btrim(v_item->>'product');
      v_expiration := (v_item->>'expiration')::date; v_quantity := (v_item->>'quantity')::numeric;
      v_product := null; v_batch := null; v_external_warehouse := null; v_status := null;

      if v_row is null or v_row < 1 or coalesce(v_sku, '') = '' or coalesce(v_lot, '') = '' or coalesce(v_name, '') = ''
         or v_expiration is null or v_quantity is null or v_quantity <= 0
         or v_unit is null or v_unit not in ('unidades', 'cajas', 'kilogramos')
         or (v_unit <> 'kilogramos' and v_quantity <> trunc(v_quantity)) then
        v_status := 'invalid_row';
      end if;

      if v_status is null then
        select * into v_product from public.products where company_id = v_company and sku = v_sku;
        if v_product.id is not null then
          select * into v_batch from public.batches where product_id = v_product.id and batch_number = v_lot;
        end if;
        if p_mode = 'manual' then
          if not exists (select 1 from public.warehouses w where w.company_id = v_company and w.code = v_warehouse and w.active) then
            v_status := 'warehouse_not_found';
          elsif v_product.source_system = 'erp' or v_batch.source_system = 'erp' then
            v_status := 'erp_managed';
          end if;
        else
          select m.external_warehouse_id into v_external_warehouse from public.erp_warehouse_mappings m
          where m.company_id = v_company and m.warehouse_code = v_warehouse
          order by m.external_warehouse_id limit 1;
          if v_external_warehouse is null then v_status := 'warehouse_not_mapped'; end if;
        end if;
      end if;
      if v_status is null and v_product.id is not null and v_product.unit_of_measure <> v_unit then v_status := 'unit_mismatch'; end if;
      if v_status is null and v_batch.id is not null and v_batch.expiration_date is distinct from v_expiration then v_status := 'expiration_mismatch'; end if;

      -- Reintento de esta misma importación: ya está hecha.
      if v_status is null and not p_dry_run and exists (
        select 1 from public.stock_import_rows r
        where r.company_id = v_company and r.request_id = p_request_id and r.row_number = v_row
      ) then v_status := 'imported'; end if;

      -- Volver a subir el archivo duplicaría stock. Un envío rechazado por el ERP o un pallet borrado no cuentan.
      if v_status is null and (
        (v_batch.id is not null and exists (
          select 1 from public.pallets p where p.batch_id = v_batch.id and p.warehouse_code = v_warehouse and p.status = 'in_warehouse'
        ))
        or (v_batch.id is not null and exists (
          select 1 from public.erp_stock_balances s where s.batch_id = v_batch.id and s.warehouse_code = v_warehouse and s.quantity > 0
        ))
        or exists (
          select 1 from public.stock_import_rows r
          left join public.erp_outbox_events e on e.id = r.outbox_event_id
          where r.company_id = v_company and r.sku = v_sku and r.lot = v_lot and r.warehouse_code = v_warehouse
            and ((r.outbox_event_id is not null and e.status <> 'failed') or r.pallet_id is not null)
        )
      ) then v_status := 'already_has_stock'; end if;

      if v_status is null and p_dry_run then v_status := 'ok'; end if;

      if v_status is null then
        v_id := gen_random_uuid();
        if p_mode = 'manual' then
          if v_product.id is null then
            insert into public.products (company_id, sku, name, unit_of_measure)
            values (v_company, v_sku, v_name, v_unit) returning * into v_product;
          end if;
          if v_batch.id is null then
            insert into public.batches (product_id, batch_number, expiration_date, quantity)
            values (v_product.id, v_lot, v_expiration, 0) returning * into v_batch;
          end if;
          insert into public.pallets (id, company_id, batch_id, quantity, current_location, warehouse_code)
          values (v_id, v_company, v_batch.id, v_quantity, 'Depósito', v_warehouse);
          insert into public.stock_import_rows (company_id, request_id, row_number, sku, lot, warehouse_code, pallet_id)
          values (v_company, p_request_id, v_row, v_sku, v_lot, v_warehouse, v_id);
        else
          v_key := 'stock-import:' || p_request_id::text || ':' || v_row;
          insert into public.erp_outbox_events (id, company_id, event_type, aggregate_id, idempotency_key, payload, created_by)
          values (v_id, v_company, 'stock_import_requested', v_id, v_key, jsonb_build_object(
            'contractVersion', 1,
            'idempotencyKey', v_key,
            'sku', v_sku,
            'productName', v_name,
            'lotNumber', v_lot,
            'expirationDate', v_expiration,
            'warehouseExternalId', v_external_warehouse,
            'quantity', v_quantity,
            'uom', coalesce(v_product.external_uom, public.erp_outbox_default_uom(v_unit)),
            'requestedAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'requestedBy', jsonb_build_object('id', auth.uid(), 'name', v_user_name)
          ), auth.uid());
          insert into public.stock_import_rows (company_id, request_id, row_number, sku, lot, warehouse_code, outbox_event_id)
          values (v_company, p_request_id, v_row, v_sku, v_lot, v_warehouse, v_id);
        end if;
        v_status := 'imported';
      end if;
    exception when others then
      -- El bloque revierte solo esta fila: las demás siguen.
      v_status := 'write_failed';
    end;
    v_results := v_results || jsonb_build_object('row', coalesce(v_row, 0), 'status', v_status);
  end loop;
  return v_results;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_pallet_with_items(p_items jsonb, p_warehouse_code text DEFAULT NULL::text)
 RETURNS TABLE(pallet_id uuid, qr_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare caller public.users; target public.pallets; entry record; item_count integer;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  select * into caller from public.users where id = auth.uid() and revoked_at is null;
  if not found or caller.role not in ('logistics_manager', 'warehouse_operator') then
    raise exception 'No tenés permisos para armar pallets.' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'Contenido inválido.' using errcode = '22023'; end if;
  item_count := jsonb_array_length(p_items);
  if item_count < 1 or item_count > 100 then raise exception 'Ingresá entre 1 y 100 ítems.' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) x where jsonb_typeof(x) <> 'object'
    or jsonb_typeof(x->'quantity') is distinct from 'number'
    or jsonb_typeof(x->'batch_id') is distinct from 'string') then
    raise exception 'Cada ítem requiere lote y cantidad numérica.' using errcode = '22023';
  end if;
  if (select count(distinct x.batch_id) from jsonb_to_recordset(p_items) x(batch_id uuid, quantity numeric)) <> item_count then
    raise exception 'No repitas un lote: sumá su cantidad en un solo ítem.' using errcode = '22023';
  end if;
  -- Orden global de lotes/saldos para evitar interbloqueos entre dos armados mixtos.
  for entry in select x.batch_id, x.quantity, product.unit_of_measure, batch.company_id
    from jsonb_to_recordset(p_items) x(batch_id uuid, quantity numeric)
    left join public.batches batch on batch.id = x.batch_id
    left join public.products product on product.id = batch.product_id order by x.batch_id
  loop
    if entry.company_id is distinct from caller.company_id or entry.quantity is null
      or public.erp_sync_quantity_problem(entry.quantity, entry.unit_of_measure, false) is not null then
      raise exception 'Revisá el lote y la cantidad de cada ítem.' using errcode = '22023';
    end if;
  end loop;
  for entry in select x.* from jsonb_to_recordset(p_items) x(batch_id uuid, quantity numeric) order by x.batch_id
  loop
    if target.id is null then
      insert into public.pallets(company_id, batch_id, quantity, warehouse_code, current_location)
      values (caller.company_id, entry.batch_id, entry.quantity,
        nullif(btrim(p_warehouse_code), ''), 'Depósito')
      returning * into target;
    else
      insert into public.pallet_items(pallet_id, batch_id, quantity) values (target.id, entry.batch_id, entry.quantity);
    end if;
  end loop;
  return query select target.id, target.qr_code;
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_pallet_to_warehouse(p_qr_code text, p_reason text)
 RETURNS TABLE(outcome text, pallet_id uuid, qr_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare caller public.users; p public.pallets; item record; source_order uuid;
begin
  -- El rol efectivo service_role conserva el flujo de cron; las validaciones
  -- existentes de rol, empresa y estado siguen vigentes después del control.
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  select * into caller from public.users where id = auth.uid() and revoked_at is null;
  if not found or caller.role <> 'logistics_manager' then
    return query select 'forbidden', null::uuid, null::text; return;
  end if;
  if p_qr_code is null or length(btrim(p_qr_code)) not between 1 and 512
    or p_reason is null or length(btrim(p_reason)) not between 1 and 1000 then
    return query select 'invalid_input', null::uuid, null::text; return;
  end if;
  select * into p from public.pallets pallet where pallet.qr_code = btrim(p_qr_code)
    and pallet.company_id = caller.company_id for update;
  if not found then return query select 'pallet_not_found', null::uuid, null::text; return; end if;
  -- Un reintento no genera otro movimiento ni evento.
  if p.status = 'in_warehouse' then return query select 'already_in_warehouse', p.id, p.qr_code; return; end if;
  if p.status not in ('delivered', 'delivery_discrepancy', 'received') then
    return query select 'invalid_status', p.id, p.qr_code; return;
  end if;
  perform 1 from public.warehouses w where w.company_id = caller.company_id
    and w.code = p.warehouse_code and w.active for update;
  if not found then
    return query select 'warehouse_inactive', p.id, p.qr_code; return;
  end if;
  -- No introduce stock ERP que aún no figure en el saldo. Reingresar no modifica ese saldo.
  for item in select * from public.pallet_items i where i.pallet_id = p.id order by i.batch_id loop
    perform public.assert_pallet_item_stock(caller.company_id, p.id, item.batch_id, p.warehouse_code, item.quantity);
  end loop;
  select op.order_id into source_order from public.order_pallets op
    join public.dispatch_orders o on o.id = op.order_id
    where op.pallet_id = p.id and o.confirmed_at is not null order by o.confirmed_at desc limit 1;
  update public.pallets set status = 'in_warehouse', current_location = 'Depósito', current_location_id = null where id = p.id;
  insert into public.movements(pallet_id, order_id, origin_location, destination_location, resulting_status, user_id)
    values (p.id, source_order, p.current_location, 'Depósito', 'in_warehouse', caller.id);
  insert into public.traceability_events(company_id, pallet_id, order_id, event_type, user_id, details)
    values (caller.company_id, p.id, source_order, 'pallet_returned', caller.id,
      jsonb_build_object('reason', btrim(p_reason), 'previous_status', p.status,
        'warehouse_code', p.warehouse_code, 'items', public.pallet_content_snapshot(p.id)));
  return query select 'returned', p.id, p.qr_code;
end;
$function$;
