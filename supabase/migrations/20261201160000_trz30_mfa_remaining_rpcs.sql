-- TRZ-30: protección MFA para las RPC operativas restantes y auxiliares
-- expuestos. Se conservan las definiciones, validaciones y grants previos.
-- Las funciones públicas de registro y los cálculos puros quedan excluidos.

CREATE OR REPLACE FUNCTION public.approve_access_request(p_request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager_company uuid;
  request public.access_requests%rowtype;
  account auth.users%rowtype;
  declared_name text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  select u.company_id into manager_company from public.users u
    where u.id = auth.uid() and u.role = 'logistics_manager' and u.revoked_at is null for share;
  if manager_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
  select ar.* into request from public.access_requests ar
    where ar.id = p_request_id and ar.company_id = manager_company for update;
  if not found then raise exception 'Solicitud no disponible' using errcode = 'P3701'; end if;
  if request.status <> 'pending' then raise exception 'La solicitud ya no está pendiente' using errcode = 'P3702'; end if;
  if request.requested_role not in ('warehouse_operator', 'driver_operator') then
    raise exception 'Rol solicitado inválido' using errcode = 'P3703';
  end if;
  select a.* into account from auth.users a where a.id = request.user_id for share;
  if not found or account.email is null or btrim(account.email) = '' then
    raise exception 'Cuenta sin email disponible' using errcode = 'P3704';
  end if;
  if jsonb_typeof(account.raw_user_meta_data -> 'name') is distinct from 'string' then
    raise exception 'El solicitante debe completar su nombre' using errcode = 'P3705';
  end if;
  declared_name := btrim(account.raw_user_meta_data ->> 'name');
  if declared_name = '' or char_length(declared_name) > 100 then
    raise exception 'El solicitante debe completar un nombre válido' using errcode = 'P3705';
  end if;
  if exists (select 1 from public.users u where u.id = request.user_id) then
    raise exception 'El usuario ya tiene perfil operativo' using errcode = 'P3706';
  end if;
  insert into public.users (id, company_id, name, email, role)
    values (request.user_id, request.company_id, declared_name, account.email, request.requested_role::public.user_role);
  update public.access_requests set status = 'approved' where id = request.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_order_driver(p_order_id uuid, p_driver_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager_company uuid := public.auth_company_id();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.dispatch_orders orders
    where orders.id = p_order_id and orders.company_id = manager_company
      and orders.status in ('draft', 'validating', 'has_discrepancy', 'confirmed')
  ) then
    raise exception 'Orden no disponible' using errcode = 'P3901';
  end if;
  if not exists (
    select 1 from public.users driver
    where driver.id = p_driver_id and driver.company_id = manager_company
      and driver.role = 'driver_operator' and driver.revoked_at is null
  ) then
    raise exception 'Chofer no disponible' using errcode = 'P3902';
  end if;
  update public.dispatch_orders set driver_id = p_driver_id where id = p_order_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.auth_company_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select company_id from users where id = auth.uid() and revoked_at is null) end;
$function$;

CREATE OR REPLACE FUNCTION public.auth_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select role from users where id = auth.uid() and revoked_at is null) end;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_company_subscription(p_confirmed boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_company uuid;
 v_current public.company_plans%rowtype;
 v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
 v_access_until date;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
 select u.company_id into v_company from public.users u
 where u.id = auth.uid() and u.role = 'logistics_manager' and u.revoked_at is null
 for share;
 if v_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
 if p_confirmed is distinct from true then return 'confirmation_required'; end if;
 select * into v_current from public.company_plans where company_id = v_company for update;
 if not found then return 'unassigned'; end if;
 if v_current.canceled_at is not null then return 'already_canceled'; end if;
 select max(period_end) into v_access_until from public.company_payments
 where company_id = v_company and status = 'paid' and period_end >= v_today;
 if v_access_until is null then return 'no_paid_period'; end if;
 update public.company_plans set canceled_at = now(), access_until = v_access_until where company_id = v_company;
 update public.company_payments set status = 'canceled'
 where company_id = v_company and status = 'pending' and period_start > v_access_until;
 return 'canceled';
end;
$function$;

CREATE OR REPLACE FUNCTION public.change_company_plan(p_target_code text, p_expected_code text, p_expected_assigned_at timestamp with time zone, p_request_id uuid, p_confirmed boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_company uuid;
 v_current public.company_plans%rowtype;
 v_request public.company_plan_change_requests%rowtype;
 v_price integer;
 v_applied timestamptz;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
 select u.company_id into v_company from public.users u
 where u.id = auth.uid() and u.role = 'logistics_manager' and u.revoked_at is null
 for share;
 if v_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
 if p_confirmed is distinct from true or p_request_id is null or p_expected_code is null
    or p_expected_assigned_at is null or p_target_code is null then return 'confirmation_required'; end if;
 select * into v_current from public.company_plans where company_id = v_company for update;
 if not found then return 'unassigned'; end if;
 select * into v_request from public.company_plan_change_requests
 where company_id = v_company and request_id = p_request_id;
 if found then
  if v_request.target_code = p_target_code and v_request.previous_code = p_expected_code
     and v_request.previous_assigned_at = p_expected_assigned_at
     and v_current.plan_code = v_request.target_code and v_current.assigned_at = v_request.applied_at then
   return 'already_applied';
  end if;
  return 'stale';
 end if;
 if v_current.canceled_at is not null then return 'subscription_canceled'; end if;
 if v_current.plan_code <> p_expected_code or v_current.assigned_at <> p_expected_assigned_at then return 'stale'; end if;
 select monthly_price_cents into v_price from public.subscription_plans where code = p_target_code for share;
 if not found then return 'invalid_plan'; end if;
 if v_price is null then return 'commercial_required'; end if;
 if p_target_code = v_current.plan_code then return 'same_plan'; end if;
 -- Distinta versión incluso ante dos cambios dentro de la misma transacción.
 v_applied := greatest(clock_timestamp(), v_current.assigned_at + interval '1 microsecond');
 update public.company_plans set plan_code = p_target_code, assigned_at = v_applied where company_id = v_company;
 insert into public.company_plan_change_requests values
 (v_company, p_request_id, p_expected_code, p_expected_assigned_at, p_target_code, v_applied);
 return 'changed';
end;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_delivery_pallet_items(p_order_id uuid, p_qr_code text, p_discrepancy_type text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(outcome text, pallet_id uuid, qr_code text, product_name text, product_sku text, batch_number text, registered_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.pallets; relation public.order_pallets; observed jsonb; difference text := p_discrepancy_type; result record; driver uuid; pending_count integer; has_difference boolean;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if public.auth_role() is distinct from 'driver_operator' then
    return query select 'forbidden', null::uuid, null::text, null::text, null::text, null::text, null::timestamptz; return;
  end if;
  select o.driver_id into driver from public.dispatch_orders o where o.id = p_order_id
    and o.company_id = public.auth_company_id() for update;
  if not found then return query select 'order_not_found', null::uuid, null::text, null::text, null::text, null::text, null::timestamptz; return; end if;
  if driver is distinct from auth.uid() then return query select 'forbidden', null::uuid, null::text, null::text, null::text, null::text, null::timestamptz; return; end if;
  select * into p from public.pallets where pallets.qr_code = btrim(p_qr_code) and company_id = public.auth_company_id() for update;
  select * into relation from public.order_pallets op where op.order_id = p_order_id and op.pallet_id = p.id and op.expected for update;
  if found and relation.delivery_outcome is null then
    if p_items is null and jsonb_array_length(relation.expected_items) > 1 and difference is distinct from 'missing' then
      return query select 'content_required', p.id, p.qr_code, null::text, null::text, null::text, null::timestamptz; return;
    end if;
    observed := case when difference = 'missing' then '[]'::jsonb when p_items is null then relation.expected_items else public.normalize_pallet_observations(p_items) end;
    if observed is null then
      return query select 'invalid_input', p.id, p.qr_code, null::text, null::text, null::text, null::timestamptz; return;
    end if;
    if observed <> relation.expected_items and difference is distinct from 'missing' then difference := 'content_mismatch'; end if;
  end if;
  select * into result from public.confirm_delivery_pallet_legacy(p_order_id, p_qr_code, difference);
  if result.outcome = 'delivered' then
    update public.order_pallets op set reception_items = observed where op.order_id = p_order_id and op.pallet_id = p.id;
    insert into public.traceability_events(company_id, pallet_id, order_id, event_type, user_id, details)
      values (p.company_id, p.id, p_order_id, 'reception', auth.uid(),
        jsonb_build_object('expected_items', relation.expected_items, 'detected_items', p_items, 'normalized_items', observed, 'reported_discrepancy', p_discrepancy_type, 'outcome', coalesce(difference, 'delivered')));
    select count(*) into pending_count from public.order_pallets item
    where item.order_id = p_order_id and item.expected = true and item.delivery_outcome is null;
    if pending_count = 0 and exists(select 1 from public.dispatch_orders where id=p_order_id and status='confirmed') then
      select exists (
        select 1 from public.delivery_discrepancies difference where difference.order_id = p_order_id
      ) into has_difference;
      update public.dispatch_orders set
        status = case when has_difference then 'delivered_with_discrepancy'::public.order_status else 'delivered'::public.order_status end,
        delivered_at = result.registered_at,
        delivered_by = auth.uid()
      where id = p_order_id;
      if has_difference then
        insert into public.order_notifications (
          company_id, order_id, event_type, description, created_by, created_at
        ) values (
          p.company_id, p_order_id, 'delivery_closed_with_discrepancy',
          'La entrega fue cerrada con diferencias por el chofer asignado.', auth.uid(), result.registered_at
        );
      end if;
    end if;
  end if;
  return query select result.outcome, result.pallet_id, result.qr_code, result.product_name, result.product_sku, result.batch_number, result.registered_at;
end;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_dispatch_order(p_order_id uuid)
 RETURNS TABLE(outcome text, order_id uuid, status text, confirmed_at timestamp with time zone, pallet_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order dispatch_orders%rowtype;
  v_total integer;
  v_missing integer;
  v_missing_ids uuid[];
  v_last_missing_ids uuid[];
  v_mismatched integer;
  v_confirmed_at timestamptz := now();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or auth_role() is distinct from 'warehouse_operator' then
    return query select 'forbidden', null::uuid, null::text,
      null::timestamptz, null::integer;
    return;
  end if;

  select orders.*
    into v_order
  from dispatch_orders orders
  where orders.id = p_order_id
    and orders.company_id = auth_company_id()
  for update;

  if not found then
    return query select 'order_not_found', null::uuid, null::text,
      null::timestamptz, null::integer;
    return;
  end if;

  if v_order.status <> 'draft' then
    return query select 'invalid_status', v_order.id, v_order.status::text,
      v_order.confirmed_at, null::integer;
    return;
  end if;

  select count(*)
    into v_total
  from order_pallets relation
  where relation.order_id = p_order_id
    and relation.expected = true;

  if v_total = 0 then
    return query select 'no_pallets', v_order.id, v_order.status::text,
      null::timestamptz, null::integer;
    return;
  end if;

  select array_agg(relation.pallet_id order by relation.pallet_id)
    into v_missing_ids
  from order_pallets relation
  where relation.order_id = p_order_id
    and relation.expected = true
    and relation.validated_at is null;

  v_missing := coalesce(array_length(v_missing_ids, 1), 0);

  if v_missing > 0 then
    select notification.missing_pallet_ids
      into v_last_missing_ids
    from order_notifications notification
    where notification.order_id = p_order_id
      and notification.event_type = 'dispatch_missing_pallets'
    order by notification.seq desc
    limit 1;

    if v_last_missing_ids is null or v_last_missing_ids <> v_missing_ids then
      insert into order_notifications (
        company_id,
        order_id,
        missing_pallet_ids,
        event_type,
        description,
        created_by
      ) values (
        auth_company_id(),
        p_order_id,
        v_missing_ids,
        'dispatch_missing_pallets',
        format('Quedan %s pallet(s) esperados sin validar; no se pudo confirmar el despacho.', v_missing),
        auth.uid()
      );
    end if;

    return query select 'missing_pallets', v_order.id, v_order.status::text,
      null::timestamptz, v_missing;
    return;
  end if;

  -- TRZ-100: pedido vs. armado, solo para órdenes del ERP con líneas.
  if v_order.external_id is not null
     and exists (select 1 from dispatch_order_lines line where line.order_id = p_order_id) then
    select count(*)
      into v_mismatched
    from (
      select line.product_id, sum(line.quantity) as requested
      from dispatch_order_lines line
      where line.order_id = p_order_id
      group by line.product_id
    ) requested
    full join (
      select content.product_id, sum(coalesce(content.quantity, 0)) as built
      from order_pallets relation
      join public.pallet_contents content on content.pallet_id = relation.pallet_id
      where relation.order_id = p_order_id
        and relation.expected = true
      group by content.product_id
    ) built on built.product_id = requested.product_id
    where round(coalesce(requested.requested, 0), 2) <> round(coalesce(built.built, 0), 2);

    if v_mismatched > 0 then
      return query select 'quantity_mismatch', v_order.id, v_order.status::text,
        null::timestamptz, null::integer;
      return;
    end if;
  end if;

  update dispatch_orders
  set status = 'confirmed',
      confirmed_at = v_confirmed_at
  where id = p_order_id;

  update pallets
  set status = 'in_transit',
      current_location = 'En tránsito'
  where id in (
    select relation.pallet_id
    from order_pallets relation
    where relation.order_id = p_order_id
      and relation.expected = true
  );

  insert into traceability_events (
    company_id,
    order_id,
    event_type,
    user_id,
    details,
    created_at
  ) values (
    auth_company_id(),
    p_order_id,
    'dispatch_confirmed',
    auth.uid(),
    jsonb_build_object('pallet_count', v_total),
    v_confirmed_at
  );

  -- US-ERP-04: las órdenes que vinieron del ERP se le informan. Las cargadas a mano no tienen a quién.
  if v_order.external_id is not null then
    insert into erp_outbox_events (
      company_id,
      event_type,
      aggregate_id,
      idempotency_key,
      payload,
      created_by
    ) values (
      v_order.company_id,
      'dispatch_confirmed',
      p_order_id,
      'dispatch:' || btrim(v_order.external_id),
      erp_outbox_dispatch_payload(p_order_id, auth.uid(), v_confirmed_at),
      auth.uid()
    )
    on conflict do nothing;
  end if;

  return query select 'confirmed', v_order.id, 'confirmed'::text,
    v_confirmed_at, v_total;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_company_with_manager(p_company_name text, p_tax_id text, p_plan_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- Mismos espacios exteriores que String.trim(), como approve_access_request.
  spaces constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_uid uuid := auth.uid();
  account auth.users%rowtype;
  declared_name text;
  company_name text;
  digits text;
  v_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;

  select a.* into account from auth.users a where a.id = v_uid for update;
  if not found then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;
  if account.email_confirmed_at is null then
    raise exception 'Confirmá tu email antes de dar de alta la empresa' using errcode = 'P4101';
  end if;
  if account.email is null or btrim(account.email) = '' then
    raise exception 'Cuenta sin email disponible' using errcode = 'P4102';
  end if;
  if jsonb_typeof(account.raw_user_meta_data -> 'name') is distinct from 'string' then
    raise exception 'Completá tu nombre' using errcode = 'P4103';
  end if;
  declared_name := btrim(account.raw_user_meta_data ->> 'name', spaces);
  if declared_name = '' or char_length(declared_name) > 100 then
    raise exception 'Completá un nombre válido' using errcode = 'P4103';
  end if;

  -- Una empresa por usuario: quien ya tiene perfil (de esta u otra empresa) no crea otra.
  if exists (select 1 from public.users u where u.id = v_uid) then
    raise exception 'El usuario ya tiene perfil operativo' using errcode = 'P4104';
  end if;
  -- Con una solicitud pendiente, primero hay que esperar la respuesta. Una rechazada no impide el alta.
  if exists (select 1 from public.access_requests r where r.user_id = v_uid and r.status = 'pending') then
    raise exception 'Tenés una solicitud de acceso pendiente' using errcode = 'P4105';
  end if;

  company_name := btrim(coalesce(p_company_name, ''), spaces);
  if char_length(company_name) < 2 or char_length(company_name) > 140 then
    raise exception 'Nombre de empresa inválido' using errcode = 'P4106';
  end if;

  if p_tax_id is null or p_tax_id !~ '^[0-9 .-]+$' then
    raise exception 'CUIT inválido' using errcode = 'P4107';
  end if;
  digits := regexp_replace(p_tax_id, '[^0-9]', '', 'g');
  if not public.is_valid_cuit(digits) then
    raise exception 'CUIT inválido' using errcode = 'P4107';
  end if;
  if exists (select 1 from public.companies c where regexp_replace(c.tax_id, '[^0-9]', '', 'g') = digits) then
    raise exception 'Ya hay una empresa con ese CUIT' using errcode = 'P4108';
  end if;

  if not exists (
    select 1 from public.subscription_plans plan
    where plan.code = p_plan_code and plan.monthly_price_cents is not null
  ) then
    raise exception 'Plan no disponible para el alta' using errcode = 'P4109';
  end if;

  begin
    insert into public.companies (name, tax_id)
      values (company_name, substr(digits, 1, 2) || '-' || substr(digits, 3, 8) || '-' || substr(digits, 11, 1))
      returning id into v_company;
  exception when unique_violation then
    -- Dos altas simultáneas con el mismo CUIT: la segunda llega acá.
    raise exception 'Ya hay una empresa con ese CUIT' using errcode = 'P4108';
  end;

  -- Si este insert choca (dos altas simultáneas del mismo usuario), se revierte todo, también la empresa.
  insert into public.users (id, company_id, name, email, role)
    values (v_uid, v_company, declared_name, account.email, 'logistics_manager');
  insert into public.company_plans (company_id, plan_code) values (v_company, p_plan_code);
  insert into public.warehouses (company_id, code, name) values (v_company, 'DEP-01', 'Depósito principal');

  return v_company;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_location_with_capacity(p_warehouse_code text, p_code text, p_aisle text, p_rack text, p_level text, p_position text, p_capacity integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_company uuid := public.auth_company_id(); v_id uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logistica puede configurar capacidad.' using errcode = '42501';
  end if;
  insert into public.warehouse_locations(company_id, warehouse_code, code, aisle, rack, level, position, capacity)
  values (v_company, p_warehouse_code, p_code, p_aisle, p_rack, p_level, p_position, p_capacity)
  returning id into v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delivery_receipt_can_read(p_company_id uuid, p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select p_company_id = (select public.auth_company_id())
    and (
      (select public.auth_role()) in ('logistics_manager', 'warehouse_operator')
      or exists (
        select 1 from public.dispatch_orders orders
        where orders.id = p_order_id and orders.company_id = p_company_id and orders.driver_id = (select auth.uid())
      )
    )) end;
$function$;

CREATE OR REPLACE FUNCTION public.delivery_receipt_driver_can_write(p_object_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select exists (
    select 1
    from public.dispatch_orders orders
    where orders.id::text = (storage.foldername(p_object_name))[2]
      and orders.company_id::text = (storage.foldername(p_object_name))[1]
      and orders.company_id = (select public.auth_company_id())
      and orders.driver_id = (select auth.uid())
      and orders.status in ('confirmed', 'delivered', 'delivered_with_discrepancy')
  )) end;
$function$;

CREATE OR REPLACE FUNCTION public.dissociate_pallet_from_order(p_order_id uuid, p_pallet_id uuid)
 RETURNS TABLE(outcome text, order_id uuid, pallet_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order dispatch_orders%rowtype;
  v_order_pallet order_pallets%rowtype;
  v_pallet_status pallet_status;
  v_qr_code text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or auth_role() is distinct from 'logistics_manager' then
    return query select 'forbidden', null::uuid, null::uuid;
    return;
  end if;

  select orders.*
    into v_order
  from dispatch_orders orders
  where orders.id = p_order_id
    and orders.company_id = auth_company_id()
  for update;

  if not found then
    return query select 'order_not_found', null::uuid, null::uuid;
    return;
  end if;

  if v_order.status <> 'draft' then
    return query select 'not_removable', v_order.id, p_pallet_id;
    return;
  end if;

  select relation.*
    into v_order_pallet
  from order_pallets relation
  where relation.order_id = p_order_id
    and relation.pallet_id = p_pallet_id
  for update;

  if not found then
    return query select 'pallet_not_in_order', v_order.id, p_pallet_id;
    return;
  end if;

  if v_order_pallet.validated_at is not null then
    return query select 'not_removable', v_order.id, p_pallet_id;
    return;
  end if;

  select pallet.status, pallet.qr_code
    into v_pallet_status, v_qr_code
  from pallets pallet
  where pallet.id = p_pallet_id
    and pallet.company_id = auth_company_id()
  for update;

  if not found or v_pallet_status <> 'assigned' then
    return query select 'invalid_pallet_state', v_order.id, p_pallet_id;
    return;
  end if;

  delete from order_pallets relation
  where relation.order_id = p_order_id
    and relation.pallet_id = p_pallet_id;

  update pallets
  set status = 'in_warehouse'
  where id = p_pallet_id
    and company_id = auth_company_id();

  insert into traceability_events (
    company_id,
    pallet_id,
    order_id,
    event_type,
    user_id,
    details
  ) values (
    auth_company_id(),
    p_pallet_id,
    p_order_id,
    'pallet_dissociated',
    auth.uid(),
    jsonb_build_object('qr_code', v_qr_code)
  );

  return query select 'dissociated', v_order.id, p_pallet_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.driver_distributor_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from (select distinct orders.distributor_id
  from public.dispatch_orders orders
  where orders.driver_id = (select auth.uid())
    and orders.company_id = public.auth_company_id()) as mfa_source where not (current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()));
$function$;

CREATE OR REPLACE FUNCTION public.erp_company_provider(p_company_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if (select auth.role()) is distinct from 'service_role'
     and (auth.uid() is null or public.auth_company_id() is distinct from p_company_id) then
    raise exception 'No podés consultar el ERP de otra empresa.' using errcode = '42501';
  end if;
  return (select settings.erp_provider from public.erp_company_settings settings where settings.company_id = p_company_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_dispatched_unreported(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(order_id uuid, order_external_id text, order_status text, confirmed_at timestamp with time zone, distributor_name text, event_id uuid, event_status text, attempts integer, last_error_code text, next_attempt_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede consultar la integración con el ERP.' using errcode = '42501';
  end if;

  return query
  select
    o.id, o.external_id, o.status::text, o.confirmed_at, d.name,
    e.id, coalesce(e.status, 'missing'), e.attempts, e.last_error_code, e.next_attempt_at,
    count(*) over ()
  from public.dispatch_orders o
  left join public.distributors d on d.id = o.distributor_id
  left join public.erp_outbox_events e
    on e.event_type = 'dispatch_confirmed' and e.aggregate_id = o.id and e.company_id = o.company_id
  where o.company_id = v_company and o.external_id is not null and o.confirmed_at is not null
    and (e.id is null or e.status <> 'sent')
  order by o.confirmed_at asc, o.id
  limit greatest(1, least(coalesce(p_limit, 20), 100))
  offset greatest(0, coalesce(p_offset, 0));
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_integration_activity(p_kind text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(kind text, id uuid, status text, occurred_at timestamp with time zone, finished_at timestamp with time zone, attempts integer, next_attempt_at timestamp with time zone, error_code text, error_message text, error_count integer, order_id uuid, order_external_id text, pallet_count integer, erp_reference text, provider text, erp_document_status text, trigger_source text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
  v_search text := nullif(btrim(p_search), '');
  v_pattern text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede consultar la integración con el ERP.' using errcode = '42501';
  end if;
  if p_kind is not null and p_kind not in ('sync', 'dispatch_confirmed') then
    raise exception 'Tipo de evento inválido: %.', p_kind using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('running', 'success', 'partial', 'failed', 'pending', 'processing', 'sent') then
    raise exception 'Estado inválido: %.', p_status using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_from >= p_to then
    raise exception 'El rango de fechas es inválido.' using errcode = '22023';
  end if;
  if v_search is not null and length(v_search) > 100 then
    raise exception 'La búsqueda admite hasta 100 caracteres.' using errcode = '22023';
  end if;
  v_pattern := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  with activity as (
    select
      'sync'::text as kind, run.id, run.status, run.started_at as occurred_at, run.finished_at,
      null::integer as attempts, null::timestamptz as next_attempt_at, null::text as error_code,
      run.error_message, jsonb_array_length(run.errors) as error_count,
      null::uuid as order_id, null::text as order_external_id, null::integer as pallet_count,
      null::text as erp_reference, run.provider, null::text as erp_document_status,
      run.trigger_source
    from public.erp_sync_runs run
    where run.company_id = v_company
      and (p_kind is null or p_kind = 'sync')
      and (v_search is null or exists (
        select 1 from jsonb_array_elements(run.errors) err where err->>'external_id' ilike v_pattern))
    union all
    select
      event.event_type, event.id, event.status, event.created_at, event.sent_at,
      event.attempts, event.next_attempt_at, event.last_error_code,
      event.last_error, case when event.last_error is null then 0 else 1 end,
      event.aggregate_id, coalesce(orders.external_id, event.payload->>'orderExternalId'),
      jsonb_array_length(coalesce(event.payload->'lines', '[]'::jsonb)),
      event.erp_reference, null::text, event.erp_document_status,
      null::text
    from public.erp_outbox_events event
    left join public.dispatch_orders orders
      on orders.id = event.aggregate_id and orders.company_id = event.company_id
    where event.company_id = v_company
      and (p_kind is null or p_kind = event.event_type)
      and (v_search is null
        or orders.external_id ilike v_pattern
        or event.payload->>'orderExternalId' ilike v_pattern
        or exists (
          select 1
          from jsonb_array_elements(coalesce(event.payload->'lines', '[]'::jsonb)) line
          left join public.pallets pallet
            on pallet.qr_code = line->>'palletCode' and pallet.company_id = event.company_id
          where line->>'palletCode' ilike v_pattern
             or line->>'lotExternalId' ilike v_pattern
             or pallet.external_id ilike v_pattern))
  )
  select
    a.kind, a.id, a.status, a.occurred_at, a.finished_at, a.attempts, a.next_attempt_at, a.error_code,
    a.error_message, a.error_count, a.order_id, a.order_external_id, a.pallet_count, a.erp_reference,
    a.provider, a.erp_document_status, a.trigger_source, count(*) over ()
  from activity a
  where (p_status is null or a.status = p_status)
    and (p_from is null or a.occurred_at >= p_from)
    and (p_to is null or a.occurred_at < p_to)
  order by a.occurred_at desc, a.id
  limit greatest(1, least(coalesce(p_limit, 20), 100))
  offset greatest(0, coalesce(p_offset, 0));
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_integration_event_detail(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
  v_result jsonb;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede consultar la integración con el ERP.' using errcode = '42501';
  end if;

  if p_kind = 'sync' then
    select jsonb_build_object(
      'kind', 'sync', 'id', run.id, 'status', run.status, 'provider', run.provider,
      'startedAt', run.started_at, 'finishedAt', run.finished_at,
      'errorMessage', run.error_message, 'counters', run.counters, 'errors', run.errors,
      'triggeredByName', actor.name, 'triggerSource', run.trigger_source)
    into v_result
    from public.erp_sync_runs run
    left join public.users actor on actor.id = run.triggered_by
    where run.id = p_id and run.company_id = v_company;
  elsif p_kind = 'dispatch_confirmed' then
    select jsonb_build_object(
      'kind', event.event_type, 'id', event.id, 'status', event.status, 'attempts', event.attempts,
      'createdAt', event.created_at, 'lastAttemptAt', event.last_attempt_at,
      'nextAttemptAt', event.next_attempt_at, 'sentAt', event.sent_at,
      'errorCode', event.last_error_code, 'errorMessage', event.last_error,
      'erpReference', event.erp_reference, 'erpDuplicate', event.erp_duplicate,
      'erpDocumentStatus', event.erp_document_status,
      'erpDocumentCheckedAt', event.erp_document_checked_at,
      'erpDocumentConfirmedSeenAt', event.erp_document_confirmed_seen_at,
      'order', jsonb_build_object(
        'id', event.aggregate_id,
        'externalId', coalesce(orders.external_id, event.payload->>'orderExternalId'),
        'status', orders.status),
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
            'palletCode', line->>'palletCode',
            'orderLineExternalId', line->>'orderLineExternalId',
            'productExternalId', line->>'productExternalId',
            'lotExternalId', line->>'lotExternalId',
            'quantity', line->'quantity',
            'uom', line->>'uom') order by line->>'palletCode')
        from jsonb_array_elements(coalesce(event.payload->'lines', '[]'::jsonb)) line), '[]'::jsonb),
      'retries', coalesce((
        select jsonb_agg(jsonb_build_object(
            'requestedAt', retry.requested_at, 'requestedByName', requester.name,
            'previousAttempts', retry.previous_attempts, 'previousErrorCode', retry.previous_error_code,
            'previousError', retry.previous_error) order by retry.requested_at desc)
        from public.erp_outbox_retry_requests retry
        left join public.users requester on requester.id = retry.requested_by
        where retry.event_id = event.id), '[]'::jsonb))
    into v_result
    from public.erp_outbox_events event
    left join public.dispatch_orders orders
      on orders.id = event.aggregate_id and orders.company_id = event.company_id
    where event.id = p_id and event.company_id = v_company;
  else
    raise exception 'Tipo de evento inválido: %.', p_kind using errcode = '22023';
  end if;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_integration_summary()
 RETURNS TABLE(pending_count bigint, processing_count bigint, failed_count bigint, sent_count bigint, oldest_pending_at timestamp with time zone, running_sync_count bigint, last_run_id uuid, last_run_status text, last_run_started_at timestamp with time zone, last_run_finished_at timestamp with time zone, last_success_at timestamp with time zone, unreported_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede consultar la integración con el ERP.' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from public.erp_outbox_events e where e.company_id = v_company and e.status = 'pending'),
    (select count(*) from public.erp_outbox_events e where e.company_id = v_company and e.status = 'processing'),
    (select count(*) from public.erp_outbox_events e where e.company_id = v_company and e.status = 'failed'),
    (select count(*) from public.erp_outbox_events e where e.company_id = v_company and e.status = 'sent'),
    (select min(e.created_at) from public.erp_outbox_events e where e.company_id = v_company and e.status = 'pending'),
    (select count(*) from public.erp_sync_runs r where r.company_id = v_company and r.status = 'running'),
    last_run.id, last_run.status, last_run.started_at, last_run.finished_at,
    (select max(r.finished_at) from public.erp_sync_runs r where r.company_id = v_company and r.status = 'success'),
    (select count(*)
       from public.dispatch_orders o
       left join public.erp_outbox_events e
         on e.event_type = 'dispatch_confirmed' and e.aggregate_id = o.id and e.company_id = o.company_id
      where o.company_id = v_company and o.external_id is not null and o.confirmed_at is not null
        and (e.id is null or e.status <> 'sent'))
  from (select 1) one
  left join lateral (
    select r.id, r.status, r.started_at, r.finished_at from public.erp_sync_runs r
    where r.company_id = v_company order by r.started_at desc limit 1
  ) last_run on true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_claim(p_limit integer DEFAULT 10, p_aggregate_id uuid DEFAULT NULL::uuid, p_company_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, idempotency_key text, payload jsonb, attempts integer, company_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := public.erp_outbox_actor_company();
  v_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if v_actor is not null and p_company_id is not null and p_company_id is distinct from v_actor then
    raise exception 'No podés procesar reportes al ERP de otra empresa.' using errcode = '42501';
  end if;
  v_company := coalesce(v_actor, p_company_id);

  -- Un evento que se interrumpió con los intentos ya agotados no se vuelve a tomar.
  update public.erp_outbox_events event
  set status = 'failed', locked_until = null,
      last_error_code = coalesce(event.last_error_code, 'timeout'),
      last_error = 'Se agotaron los reintentos: el último envío se interrumpió sin respuesta.'
  where event.status = 'processing' and event.locked_until < now()
    and event.attempts >= public.erp_outbox_max_attempts()
    and (v_company is null or event.company_id = v_company);

  return query
  with due as (
    select event.id
    from public.erp_outbox_events event
    where (v_company is null or event.company_id = v_company)
      and (p_aggregate_id is null or event.aggregate_id = p_aggregate_id)
      and ((event.status = 'pending' and event.next_attempt_at <= now())
        or (event.status = 'processing' and event.locked_until < now()))
    order by event.event_type = 'stock_import_requested', event.next_attempt_at, event.created_at
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update skip locked
  )
  update public.erp_outbox_events event
  set status = 'processing',
      attempts = event.attempts + 1,
      last_attempt_at = now(),
      locked_until = now() + public.erp_outbox_lease()
  from due
  where event.id = due.id
  returning event.id, event.idempotency_key, event.payload, event.attempts, event.company_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_dispatch_documents_due(p_company_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(id uuid, idempotency_key text, erp_reference text, erp_document_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.erp_outbox_actor_company();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if p_company_id is null then
    raise exception 'Falta la empresa.' using errcode = '22023';
  end if;
  if v_company is not null and v_company is distinct from p_company_id then
    raise exception 'No tenés permisos sobre los reportes de otra empresa.' using errcode = '42501';
  end if;

  return query
  select event.id, event.idempotency_key, event.erp_reference, event.erp_document_status
  from public.erp_outbox_events event
  where event.company_id = p_company_id
    and event.status = 'sent'
    and (event.erp_document_status is null or event.erp_document_status in ('draft', 'not_found', 'cancelled'))
  order by event.erp_document_checked_at nulls first, event.sent_at, event.id
  limit greatest(1, least(coalesce(p_limit, 20), 50));
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_driver_claim(p_order_id uuid)
 RETURNS TABLE(id uuid, idempotency_key text, payload jsonb, attempts integer, company_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_driver uuid := public.erp_outbox_driver_actor();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if p_order_id is null then
    raise exception 'Falta la orden.' using errcode = '22023';
  end if;

  return query
  with due as (
    select event.id
    from public.erp_outbox_events event
    where event.event_type in ('delivery_confirmed', 'delivery_receipt_attached')
      and public.erp_outbox_delivery_event_order(event) = p_order_id
      and public.erp_outbox_driver_owns(event, v_driver)
      and event.attempts < public.erp_outbox_max_attempts()
      and ((event.status = 'pending' and event.next_attempt_at <= now())
        or (event.status = 'processing' and event.locked_until < now()))
    order by event.next_attempt_at, event.created_at
    limit 10
    for update skip locked
  )
  update public.erp_outbox_events event
  set status = 'processing',
      attempts = event.attempts + 1,
      last_attempt_at = now(),
      locked_until = now() + public.erp_outbox_lease()
  from due
  where event.id = due.id
  returning event.id, event.idempotency_key, event.payload, event.attempts, event.company_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_driver_mark_failed(p_event_id uuid, p_attempt integer, p_error_code text, p_error_message text, p_retryable boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_driver uuid := public.erp_outbox_driver_actor();
  v_status text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  update public.erp_outbox_events event
  set status = case
        when p_retryable and event.attempts < public.erp_outbox_max_attempts() then 'pending'
        else 'failed'
      end,
      next_attempt_at = case
        when p_retryable and event.attempts < public.erp_outbox_max_attempts()
          then now() + public.erp_outbox_backoff(event.attempts)
        else event.next_attempt_at
      end,
      locked_until = null,
      last_error_code = left(coalesce(nullif(btrim(p_error_code), ''), 'unknown'), 40),
      last_error = left(coalesce(nullif(btrim(p_error_message), ''), 'Error desconocido al reportar al ERP.'), 500)
  where event.id = p_event_id and event.status = 'processing' and event.attempts = p_attempt
    and public.erp_outbox_driver_owns(event, v_driver)
  returning event.status into v_status;
  return v_status;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_driver_mark_sent(p_event_id uuid, p_attempt integer, p_erp_reference text, p_duplicate boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_driver uuid := public.erp_outbox_driver_actor();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  update public.erp_outbox_events event
  set status = 'sent', sent_at = now(), locked_until = null,
      erp_reference = left(nullif(btrim(p_erp_reference), ''), 300),
      erp_duplicate = coalesce(p_duplicate, false),
      last_error_code = null, last_error = null
  where event.id = p_event_id and event.status = 'processing' and event.attempts = p_attempt
    and public.erp_outbox_driver_owns(event, v_driver);
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_mark_failed(p_event_id uuid, p_attempt integer, p_error_code text, p_error_message text, p_retryable boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.erp_outbox_actor_company();
  v_status text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  update public.erp_outbox_events event
  set status = case
        when p_retryable and event.attempts < public.erp_outbox_max_attempts() then 'pending'
        else 'failed'
      end,
      next_attempt_at = case
        when p_retryable and event.attempts < public.erp_outbox_max_attempts()
          then now() + public.erp_outbox_backoff(event.attempts)
        else event.next_attempt_at
      end,
      locked_until = null,
      last_error_code = left(coalesce(nullif(btrim(p_error_code), ''), 'unknown'), 40),
      last_error = left(coalesce(nullif(btrim(p_error_message), ''), 'Error desconocido al reportar al ERP.'), 500)
  where event.id = p_event_id and event.status = 'processing' and event.attempts = p_attempt
    and (v_company is null or event.company_id = v_company)
  returning event.status into v_status;
  return v_status;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_mark_sent(p_event_id uuid, p_attempt integer, p_erp_reference text, p_duplicate boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.erp_outbox_actor_company();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  update public.erp_outbox_events event
  set status = 'sent', sent_at = now(), locked_until = null,
      erp_reference = left(nullif(btrim(p_erp_reference), ''), 300),
      erp_duplicate = coalesce(p_duplicate, false),
      last_error_code = null, last_error = null
  where event.id = p_event_id and event.status = 'processing' and event.attempts = p_attempt
    and (v_company is null or event.company_id = v_company);
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_record_dispatch_document(p_event_id uuid, p_status text, p_erp_reference text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.erp_outbox_actor_company();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('draft', 'confirmed', 'cancelled', 'not_found') then
    raise exception 'Estado de remito inválido: %.', coalesce(p_status, '(vacío)') using errcode = '22023';
  end if;

  update public.erp_outbox_events event
  set erp_document_status = p_status,
      erp_document_checked_at = now(),
      erp_document_confirmed_seen_at = coalesce(
        event.erp_document_confirmed_seen_at,
        case when p_status = 'confirmed' then now() end),
      erp_reference = coalesce(left(nullif(btrim(p_erp_reference), ''), 300), event.erp_reference)
  where event.id = p_event_id
    and event.status = 'sent'
    and event.erp_document_status is distinct from 'not_tracked'
    and (v_company is null or event.company_id = v_company);
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_requeue(p_event_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede reintentar reportes al ERP.' using errcode = '42501';
  end if;
  update public.erp_outbox_events event
  set status = 'pending', next_attempt_at = now()
  where event.id = p_event_id and event.company_id = public.auth_company_id()
    and event.status in ('pending', 'failed');
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_outbox_retry_failed(p_event_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
  v_event public.erp_outbox_events;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede reintentar reportes al ERP.' using errcode = '42501';
  end if;

  select * into v_event from public.erp_outbox_events
    where id = p_event_id and company_id = v_company
    for update;
  if not found then
    raise exception 'El reporte no existe o no pertenece a tu empresa.' using errcode = 'P0002';
  end if;
  if v_event.status <> 'failed' then
    raise exception 'Solo se pueden reintentar reportes fallidos (estado actual: %).', v_event.status using errcode = '55000';
  end if;

  update public.erp_outbox_events set status = 'pending', next_attempt_at = now() where id = v_event.id;

  insert into public.erp_outbox_retry_requests
    (company_id, event_id, requested_by, previous_status, previous_attempts, previous_error_code, previous_error)
  values
    (v_company, v_event.id, auth.uid(), v_event.status, v_event.attempts, v_event.last_error_code, v_event.last_error);

  return v_event.aggregate_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_save_company_config(p_provider text, p_base_url text DEFAULT NULL::text, p_odoo_database text DEFAULT NULL::text, p_odoo_username text DEFAULT NULL::text, p_item_group text DEFAULT NULL::text, p_timeout_ms integer DEFAULT NULL::integer, p_mock_scenario text DEFAULT NULL::text, p_mock_dispatch_status text DEFAULT NULL::text, p_api_key text DEFAULT NULL::text, p_api_secret text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
  v_previous public.erp_company_settings;
  v_secret_id uuid;
  v_stored jsonb;
  v_key text := nullif(btrim(p_api_key), '');
  v_secret text := nullif(btrim(p_api_secret), '');
  v_base_url text := nullif(regexp_replace(btrim(coalesce(p_base_url, '')), '/+$', ''), '');
  v_same_target boolean;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede configurar el ERP de la empresa.' using errcode = '42501';
  end if;
  if p_provider is not null and p_provider not in ('mock', 'erpnext', 'odoo') then
    raise exception 'Proveedor de ERP inválido.' using errcode = '22023';
  end if;

  select * into v_previous from public.erp_company_settings where company_id = v_company for update;
  select credentials.vault_secret_id into v_secret_id
    from public.erp_company_credentials credentials where credentials.company_id = v_company for update;

  -- Desactivar, o un proveedor sin credenciales (mock): no queda ningún secreto guardado.
  if p_provider is null or p_provider = 'mock' then
    if v_secret_id is not null then
      delete from public.erp_company_credentials where company_id = v_company;
      delete from vault.secrets where id = v_secret_id;
    end if;
    v_key := null;
    v_secret := null;
  else
    if v_base_url is null then
      raise exception 'Falta la URL del ERP.' using errcode = '22023';
    end if;
    v_same_target := v_previous.erp_provider is not distinct from p_provider
      and v_previous.erp_base_url is not distinct from v_base_url;
    if v_secret_id is not null and v_same_target then
      select decrypted_secret::jsonb into v_stored from vault.decrypted_secrets where id = v_secret_id;
      v_key := coalesce(v_key, nullif(v_stored->>'apiKey', ''));
      v_secret := coalesce(v_secret, nullif(v_stored->>'apiSecret', ''));
    end if;
    if p_provider = 'odoo' then
      v_secret := null;
    end if;
    if v_key is null or (p_provider = 'erpnext' and v_secret is null) then
      raise exception 'Faltan las credenciales del ERP.' using errcode = '22023';
    end if;

    if v_secret_id is null then
      v_secret_id := vault.create_secret(
        jsonb_build_object('apiKey', v_key, 'apiSecret', v_secret)::text,
        'trazflow_erp_credentials_' || v_company::text,
        'TRZ-112: credenciales del ERP de la empresa'
      );
      insert into public.erp_company_credentials (company_id, vault_secret_id) values (v_company, v_secret_id);
    else
      perform vault.update_secret(v_secret_id, jsonb_build_object('apiKey', v_key, 'apiSecret', v_secret)::text);
      update public.erp_company_credentials set updated_at = now() where company_id = v_company;
    end if;
  end if;

  insert into public.erp_company_settings (company_id, updated_at) values (v_company, now())
  on conflict (company_id) do nothing;

  update public.erp_company_settings
  set erp_provider = p_provider,
      erp_base_url = case when p_provider in ('erpnext', 'odoo') then v_base_url end,
      erp_odoo_database = case when p_provider = 'odoo' then nullif(btrim(p_odoo_database), '') end,
      erp_odoo_username = case when p_provider = 'odoo' then nullif(btrim(p_odoo_username), '') end,
      erp_item_group = case when p_provider = 'erpnext' then nullif(btrim(p_item_group), '') end,
      erp_timeout_ms = case when p_provider in ('erpnext', 'odoo') then p_timeout_ms end,
      erp_mock_scenario = case when p_provider = 'mock' then coalesce(p_mock_scenario, 'ok') end,
      erp_mock_dispatch_status = case when p_provider = 'mock' then coalesce(p_mock_dispatch_status, 'confirmed') end,
      erp_api_key_hint = right(v_key, 4),
      erp_api_secret_hint = right(v_secret, 4),
      erp_configured_by = auth.uid(),
      erp_configured_at = now(),
      updated_at = now()
  where company_id = v_company;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_apply_orders(p_run_id uuid, p_records jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  counters jsonb := '{"received":0,"created":0,"updated":0,"unchanged":0,"protected":0,"skipped":0,"failed":0,"customers_created":0,"customers_updated":0}';
  errors jsonb := '[]';
  seen text[] := '{}';
  rec jsonb;
  line jsonb;
  ext text;
  existing public.dispatch_orders;
  v_exists boolean;
  customer public.distributors;
  v_customer_ext text;
  v_customer_name text;
  v_distributor_id uuid;
  v_order_id uuid;
  v_date date;
  v_lines jsonb;
  v_line_ids text[];
  v_line_ext text;
  v_line_product_ext text;
  v_line_product_id uuid;
  v_line_product_unit text;
  v_line_quantity numeric;
  v_problem text;
  v_lines_before jsonb;
  v_lines_after jsonb;
  outcome text;
  err_message text;
  err_constraint text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  if jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'Se esperaba una lista de órdenes.' using errcode = '22023';
  end if;

  for rec in select value from jsonb_array_elements(p_records) loop
    counters := public.erp_sync_bump(counters, 'received');
    ext := nullif(btrim(rec->>'externalId'), '');
    begin
      if ext is null then raise exception 'La orden no trae externalId.'; end if;
      if ext = any(seen) then raise exception 'El externalId viene repetido en la respuesta del ERP.'; end if;
      seen := seen || ext;

      select * into existing from public.dispatch_orders
        where company_id = run.company_id and external_id = ext for update;
      v_exists := found;

      if coalesce(rec->>'status', '') not in ('pending', 'partially_delivered', 'delivered', 'cancelled') then
        raise exception 'Estado de orden desconocido: "%".', coalesce(rec->>'status', '(vacío)');
      end if;
      if rec->>'status' not in ('pending', 'partially_delivered') then
        -- Cerrada o cancelada en el ERP: no se crea ni se modifica nada local.
        if v_exists then update public.dispatch_orders set synced_at = now() where id = existing.id; end if;
        counters := public.erp_sync_bump(counters, 'skipped');
        continue;
      end if;

      if rec->>'scheduledDate' is not null and rec->>'scheduledDate' !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'La fecha prevista "%" no es YYYY-MM-DD.', rec->>'scheduledDate';
      end if;
      v_date := coalesce((rec->>'scheduledDate')::date, public.erp_sync_today());

      if v_exists and existing.status <> 'draft' then
        update public.dispatch_orders set synced_at = now() where id = existing.id;
        counters := public.erp_sync_bump(counters, 'protected');
        continue;
      end if;

      -- Líneas: se validan todas antes de tocar nada.
      if jsonb_typeof(rec->'lines') is distinct from 'array' or jsonb_array_length(rec->'lines') = 0 then
        raise exception 'La orden no trae líneas: no se importa.';
      end if;
      v_lines := '[]';
      v_line_ids := '{}';
      for line in select value from jsonb_array_elements(rec->'lines') loop
        v_line_ext := nullif(btrim(line->>'externalId'), '');
        if v_line_ext is null then raise exception 'Una línea de la orden no trae externalId.'; end if;
        if v_line_ext = any(v_line_ids) then raise exception 'La línea % viene repetida.', v_line_ext; end if;
        v_line_ids := v_line_ids || v_line_ext;

        v_line_product_ext := nullif(btrim(line->>'productExternalId'), '');
        select id, unit_of_measure into v_line_product_id, v_line_product_unit
        from public.products
        where company_id = run.company_id and external_id = v_line_product_ext;
        if not found then
          raise exception 'La línea % pide el producto %, que no está sincronizado en TrazFlow.', v_line_ext, coalesce(v_line_product_ext, '(vacío)');
        end if;
        if line->>'unit' is null then
          raise exception 'La línea % viene en "%", que no tiene equivalente en TrazFlow.', v_line_ext, coalesce(line->>'uom', '(vacía)');
        end if;
        if line->>'unit' <> v_line_product_unit then
          raise exception 'La línea % viene en "%" pero el producto se mide en %.', v_line_ext, line->>'uom', v_line_product_unit;
        end if;
        if jsonb_typeof(line->'quantity') is distinct from 'number' then
          raise exception 'La cantidad de la línea % no es un número.', v_line_ext;
        end if;
        v_line_quantity := (line->>'quantity')::numeric;
        v_problem := public.erp_sync_quantity_problem(v_line_quantity, v_line_product_unit, false);
        if v_problem is not null then raise exception 'Línea %: %', v_line_ext, v_problem; end if;

        v_lines := v_lines || jsonb_build_object(
          'external_id', v_line_ext,
          'product_id', v_line_product_id,
          'quantity', v_line_quantity,
          'external_uom', left(nullif(btrim(line->>'uom'), ''), 60),
          'external_warehouse_id', left(nullif(btrim(line->>'warehouseExternalId'), ''), 300));
      end loop;

      v_customer_ext := nullif(btrim(rec->'customer'->>'externalId'), '');
      v_customer_name := nullif(btrim(rec->'customer'->>'name'), '');
      if v_customer_ext is null or v_customer_name is null then
        raise exception 'La orden no trae el cliente (externalId y nombre).';
      end if;
      select * into customer from public.distributors
        where company_id = run.company_id and external_id = v_customer_ext for update;
      if not found then
        insert into public.distributors (company_id, name, external_id, source_system, synced_at)
        values (run.company_id, v_customer_name, v_customer_ext, 'erp', now())
        returning id into v_distributor_id;
        counters := public.erp_sync_bump(counters, 'customers_created');
      else
        v_distributor_id := customer.id;
        if customer.name is distinct from v_customer_name then
          update public.distributors set name = v_customer_name, synced_at = now() where id = customer.id;
          counters := public.erp_sync_bump(counters, 'customers_updated');
        else
          update public.distributors set synced_at = now() where id = customer.id;
        end if;
      end if;

      if not v_exists then
        insert into public.dispatch_orders (company_id, distributor_id, created_by, status, estimated_dispatch_date, external_id, source_system, synced_at)
        values (run.company_id, v_distributor_id, run.triggered_by, 'draft', v_date, ext, 'erp', now())
        returning id into v_order_id;
        outcome := 'created';
      elsif (existing.distributor_id, existing.estimated_dispatch_date) is distinct from (v_distributor_id, v_date) then
        v_order_id := existing.id;
        update public.dispatch_orders
        set distributor_id = v_distributor_id, estimated_dispatch_date = v_date, synced_at = now()
        where id = existing.id;
        outcome := 'updated';
      else
        v_order_id := existing.id;
        update public.dispatch_orders set synced_at = now() where id = existing.id;
        outcome := 'unchanged';
      end if;

      -- Espejo de las líneas (la orden está en borrador).
      select coalesce(jsonb_agg(jsonb_build_array(external_id, product_id, quantity, external_uom, external_warehouse_id) order by external_id), '[]')
        into v_lines_before
      from public.dispatch_order_lines where order_id = v_order_id;

      delete from public.dispatch_order_lines
      where order_id = v_order_id and not (external_id = any(v_line_ids));
      insert into public.dispatch_order_lines
        (company_id, order_id, external_id, product_id, quantity, external_uom, external_warehouse_id, synced_at)
      select run.company_id, v_order_id, item.external_id, item.product_id, item.quantity, item.external_uom,
             item.external_warehouse_id, now()
      from jsonb_to_recordset(v_lines) as item(
        external_id text, product_id uuid, quantity numeric, external_uom text, external_warehouse_id text)
      on conflict (order_id, external_id) do update
      set product_id = excluded.product_id,
          quantity = excluded.quantity,
          external_uom = excluded.external_uom,
          external_warehouse_id = excluded.external_warehouse_id,
          synced_at = excluded.synced_at;

      select coalesce(jsonb_agg(jsonb_build_array(external_id, product_id, quantity, external_uom, external_warehouse_id) order by external_id), '[]')
        into v_lines_after
      from public.dispatch_order_lines where order_id = v_order_id;
      if outcome = 'unchanged' and v_lines_before is distinct from v_lines_after then
        outcome := 'updated';
      end if;

      counters := public.erp_sync_bump(counters, outcome);
    exception when others then
      get stacked diagnostics err_message = message_text, err_constraint = constraint_name;
      counters := public.erp_sync_bump(counters, 'failed');
      errors := errors || public.erp_sync_error('orders', ext, err_message, err_constraint);
    end;
  end loop;

  perform public.erp_sync_save(run.id, 'orders', counters, errors);
  return counters;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_apply_warehouses(p_run_id uuid, p_records jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  counters jsonb := '{"received":0,"created":0,"adopted":0,"merged":0,"updated":0,"unchanged":0,"failed":0,"deactivated":0}';
  errors jsonb := '[]';
  notices jsonb := '[]';
  seen text[] := '{}';
  -- Un depósito que falla igual cuenta como presente: no se desactiva por un error de esta corrida.
  present text[];
  rec jsonb;
  ext text;
  existing public.warehouses;
  target public.warehouses;
  v_name text;
  v_active boolean;
  v_code text;
  v_deactivated integer;
  v_gone_notices jsonb;
  outcome text;
  err_message text;
  err_constraint text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  if jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'Se esperaba una lista de depósitos.' using errcode = '22023';
  end if;

  select coalesce(array_agg(key), '{}') into present
  from (select nullif(btrim(value->>'externalId'), '') as key from jsonb_array_elements(p_records)) keys
  where key is not null;

  for rec in
    select item.value
    from jsonb_array_elements(p_records) with ordinality as item(value, position)
    left join public.erp_warehouse_mappings mapping
      on mapping.company_id = run.company_id and mapping.external_warehouse_id = nullif(btrim(item.value->>'externalId'), '')
    order by mapping.created_at nulls last, mapping.external_warehouse_id, item.position
  loop
    counters := public.erp_sync_bump(counters, 'received');
    ext := nullif(btrim(rec->>'externalId'), '');
    begin
      if ext is null then raise exception 'El depósito no trae externalId.'; end if;
      if length(ext) > 300 then raise exception 'El externalId del depósito es demasiado largo.'; end if;
      if ext = any(seen) then raise exception 'El externalId viene repetido en la respuesta del ERP.'; end if;
      seen := seen || ext;
      v_name := left(coalesce(nullif(btrim(rec->>'name'), ''), ext), 140);
      if jsonb_typeof(rec->'active') is distinct from 'boolean' then
        raise exception 'El depósito no informa si está activo.';
      end if;
      v_active := (rec->>'active')::boolean;

      select * into existing from public.warehouses
        where company_id = run.company_id and external_id = ext for update;
      if found then
        if (existing.name, existing.active) is distinct from (v_name, v_active) then
          update public.warehouses set name = v_name, active = v_active, synced_at = now() where id = existing.id;
          outcome := 'updated';
          if existing.active and not v_active then
            notices := notices || public.erp_sync_error('warehouses', ext,
              format('El depósito %s está deshabilitado en el ERP: queda inactivo.', existing.code), null);
          end if;
        else
          update public.warehouses set synced_at = now() where id = existing.id;
          outcome := 'unchanged';
        end if;
        -- Por si el vínculo no está (p. ej. un depósito importado antes de que existiera el vínculo).
        insert into public.erp_warehouse_mappings (company_id, external_warehouse_id, warehouse_code, created_by)
        values (run.company_id, ext, existing.code, run.triggered_by)
        on conflict (company_id, external_warehouse_id) do nothing;
      else
        select warehouse.* into target
        from public.erp_warehouse_mappings mapping
        join public.warehouses warehouse
          on warehouse.company_id = mapping.company_id and warehouse.code = mapping.warehouse_code
        where mapping.company_id = run.company_id and mapping.external_warehouse_id = ext
        for update of warehouse;
        if found and target.external_id is null then
          update public.warehouses
          set external_id = ext, source_system = 'erp', name = v_name, active = v_active, synced_at = now()
          where id = target.id;
          outcome := 'adopted';
          notices := notices || public.erp_sync_error('warehouses', ext,
            format('Ya estaba vinculado a %s: ese depósito pasa a ser "%s" del ERP y conserva sus ubicaciones y pallets.', target.code, v_name), null);
        elsif found then
          outcome := 'merged';
          notices := notices || public.erp_sync_error('warehouses', ext,
            format('Está vinculado a %s, que ya es otro depósito del ERP: sus saldos se suman en %s.', target.code, target.code), null);
        else
          v_code := public.erp_warehouse_code(run.company_id, v_name);
          insert into public.warehouses (company_id, code, name, external_id, source_system, active, synced_at)
          values (run.company_id, v_code, v_name, ext, 'erp', v_active, now());
          insert into public.erp_warehouse_mappings (company_id, external_warehouse_id, warehouse_code, created_by)
          values (run.company_id, ext, v_code, run.triggered_by);
          outcome := 'created';
          notices := notices || public.erp_sync_error('warehouses', ext,
            format('Depósito nuevo del ERP: se importó como %s.', v_code), null);
        end if;
      end if;
      counters := public.erp_sync_bump(counters, outcome);
    exception when others then
      get stacked diagnostics err_message = message_text, err_constraint = constraint_name;
      counters := public.erp_sync_bump(counters, 'failed');
      errors := errors || public.erp_sync_error('warehouses', ext, err_message, err_constraint);
    end;
  end loop;

  -- Depósitos del ERP que ya no vienen: inactivos, nunca borrados (tienen ubicaciones, pallets e historial).
  with gone as (
    update public.warehouses
    set active = false, synced_at = now()
    where company_id = run.company_id and source_system = 'erp' and active
      and not (external_id = any(present))
    returning code, external_id
  ), logged as (
    select count(*) as total,
      coalesce(jsonb_agg(public.erp_sync_error('warehouses', external_id,
        format('El depósito %s ya no viene del ERP: queda inactivo.', code), null)), '[]') as items
    from gone
  )
  select total, items into v_deactivated, v_gone_notices from logged;
  counters := jsonb_set(counters, '{deactivated}', to_jsonb(v_deactivated));
  notices := notices || v_gone_notices;

  perform public.erp_sync_save(run.id, 'warehouses', counters, errors);
  perform public.erp_sync_save_notices(run.id, notices);
  return counters;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_finish(p_run_id uuid, p_error text DEFAULT NULL::text)
 RETURNS erp_sync_runs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  fatal text := left(nullif(btrim(p_error), ''), 500);
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  update public.erp_sync_runs
  set status = case
        when fatal is not null and counters = '{}'::jsonb then 'failed'
        when fatal is not null or jsonb_array_length(errors) > 0 then 'partial'
        else 'success'
      end,
      finished_at = now(),
      error_message = fatal
  where id = run.id
  returning * into run;
  return run;
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_save_dispatch_documents(p_run_id uuid, p_counters jsonb, p_errors jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run public.erp_sync_runs;
  allowed constant text[] := array['received', 'draft', 'confirmed', 'cancelled', 'not_found', 'failed'];
  counters jsonb := '{}';
  errors jsonb := '[]';
  item record;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  run := public.erp_sync_lock_run(p_run_id);
  if jsonb_typeof(p_counters) is distinct from 'object' or jsonb_typeof(p_errors) is distinct from 'array' then
    raise exception 'Formato inválido del resultado de la consulta de remitos.' using errcode = '22023';
  end if;
  for item in select key, value from jsonb_each(p_counters) loop
    if item.key = any(allowed) and jsonb_typeof(item.value) = 'number' then
      counters := counters || jsonb_build_object(item.key, greatest(0, (item.value #>> '{}')::numeric)::integer);
    end if;
  end loop;
  select coalesce(jsonb_agg(public.erp_sync_error(
      'dispatch_document',
      left(nullif(btrim(err.value->>'external_id'), ''), 300),
      coalesce(nullif(btrim(err.value->>'message'), ''), 'Error desconocido al consultar el remito.'),
      null) order by err.position), '[]')
    into errors
  from jsonb_array_elements(p_errors) with ordinality as err(value, position)
  where err.position <= 50 and jsonb_typeof(err.value) = 'object';

  perform public.erp_sync_save(run.id, 'dispatch_documents', counters, errors);
end;
$function$;

CREATE OR REPLACE FUNCTION public.erp_sync_start(p_company_id uuid, p_actor_id uuid, p_provider text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run_id uuid;
  v_source text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if (select auth.role()) = 'service_role' then
    if p_actor_id is not null then
      raise exception 'Una sincronización automática no tiene usuario.' using errcode = '22023';
    end if;
    if p_company_id is null or not exists (select 1 from public.companies where id = p_company_id) then
      raise exception 'Empresa inexistente.' using errcode = '22023';
    end if;
    v_source := 'automatic';
  else
    if auth.uid() is null or auth.uid() is distinct from p_actor_id
       or public.auth_role() is distinct from 'logistics_manager'
       or public.auth_company_id() is distinct from p_company_id then
      raise exception 'Solo logística de la empresa puede sincronizar con el ERP.' using errcode = '42501';
    end if;
    v_source := 'manual';
  end if;
  if p_provider is null or length(btrim(p_provider)) not between 1 and 40 then
    raise exception 'Proveedor ERP inválido.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp_sync:' || p_company_id::text, 0));
  update public.erp_sync_runs
  set status = 'failed', finished_at = now(),
      error_message = 'La ejecución quedó interrumpida y se cerró automáticamente.'
  where company_id = p_company_id and status = 'running' and started_at < now() - interval '15 minutes';
  if exists (select 1 from public.erp_sync_runs where company_id = p_company_id and status = 'running') then
    raise exception 'Ya hay una sincronización con el ERP en curso para tu empresa.' using errcode = '55P03';
  end if;

  insert into public.erp_sync_runs (company_id, triggered_by, provider, trigger_source)
  values (p_company_id, p_actor_id, btrim(p_provider), v_source)
  returning id into run_id;
  return run_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.generate_warehouse_locations(p_warehouse_code text, p_expected_layout jsonb, p_items jsonb)
 RETURNS TABLE(created integer, skipped integer, rejected integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company uuid := public.auth_company_id();
  v_warehouse public.warehouses%rowtype;
  v_item jsonb;
  v_key text;
  v_index integer;
  v_constraint text;
  v_capacity integer;
  v_common_capacity integer;
  v_first boolean := true;
  v_created integer := 0;
  v_skipped integer := 0;
  v_rejected integer := 0;
  v_columns text[] := array['aisle', 'rack', 'level', 'position'];
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede generar ubicaciones.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'La lista de ubicaciones no es válida.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 2000 then
    raise exception 'Generá entre 1 y 2000 ubicaciones.' using errcode = '22023';
  end if;
  select * into v_warehouse from public.warehouses
    where company_id = v_company and code = p_warehouse_code for update;
  if not found then raise exception 'El depósito no existe.' using errcode = 'P0002'; end if;
  if not v_warehouse.active then raise exception 'El depósito está inactivo.' using errcode = 'TF112'; end if;
  if v_warehouse.layout is distinct from p_expected_layout then
    raise exception 'La distribución cambió. Actualizá la vista previa.' using errcode = '40001';
  end if;
  -- Validate the entire request before inserting any row.
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) is distinct from 'object' or jsonb_typeof(v_item->'code') is distinct from 'string'
       or (v_item->>'code') !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$' then
      raise exception 'Código de ubicación inválido.' using errcode = '22023';
    end if;
    if v_item->'capacity' is null or v_item->'capacity' = 'null'::jsonb then
      v_capacity := null;
    elsif jsonb_typeof(v_item->'capacity') <> 'number'
      or (v_item->>'capacity') !~ '^[1-9][0-9]*$'
      or length(v_item->>'capacity') > 10 then
      raise exception 'Capacidad invalida.' using errcode = '22023';
    elsif (v_item->>'capacity')::numeric > 2147483647 then
      raise exception 'Capacidad invalida.' using errcode = '22023';
    else
      v_capacity := (v_item->>'capacity')::integer;
    end if;
    if v_first then v_common_capacity := v_capacity; v_first := false;
    elsif v_capacity is distinct from v_common_capacity then
      raise exception 'La capacidad debe ser comun a todas las ubicaciones.' using errcode = '22023';
    end if;
    for v_index in 1..4 loop
      v_key := v_columns[v_index];
      if v_index <= jsonb_array_length(v_warehouse.layout) then
        if jsonb_typeof(v_item->v_key) is distinct from 'string' or length(btrim(v_item->>v_key)) not between 1 and 40 then
          raise exception 'Coordenadas incompletas o inválidas.' using errcode = '22023';
        end if;
      elsif v_item->v_key is not null and v_item->v_key <> 'null'::jsonb then
        raise exception 'Hay coordenadas que no corresponden al depósito.' using errcode = '22023';
      end if;
    end loop;
  end loop;
  -- Shared codes may contend across warehouses: acquire unique-index entries
  -- in the same order to avoid inversions between concurrent batches.
  for v_item in select value from jsonb_array_elements(p_items) order by value->>'code' loop
    if exists (select 1 from public.warehouse_locations l where l.company_id = v_company
      and l.warehouse_code = p_warehouse_code and l.aisle = v_item->>'aisle'
      and l.rack is not distinct from v_item->>'rack'
      and l.level is not distinct from v_item->>'level'
      and l.position is not distinct from v_item->>'position') then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    begin
      insert into public.warehouse_locations(company_id, warehouse_code, code, aisle, rack, level, position, capacity)
      values (v_company, p_warehouse_code, v_item->>'code', v_item->>'aisle', v_item->>'rack', v_item->>'level', v_item->>'position', v_common_capacity);
      v_created := v_created + 1;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'warehouse_locations_coordinates_key' then v_skipped := v_skipped + 1;
      elsif v_constraint = 'warehouse_locations_company_id_code_key' then v_rejected := v_rejected + 1;
      else raise;
      end if;
    end;
  end loop;
  return query select v_created, v_skipped, v_rejected;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_company_operators()
 RETURNS TABLE(user_id uuid, name text, email text, role user_role, revoked_at timestamp with time zone, distributor_id uuid, distributor_name text, in_transit_orders integer, other_active_operators integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare caller_company uuid := public.active_manager_company_id();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if caller_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
  return query
  select u.id, u.name, u.email, u.role, u.revoked_at,
    null::uuid, null::text,
    (select count(*)::integer from public.dispatch_orders orders
      where orders.driver_id = u.id and orders.status = 'confirmed'),
    0::integer
  from public.users u
  where u.company_id = caller_company and u.role in ('warehouse_operator', 'driver_operator')
  order by u.revoked_at is not null, u.name, u.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_company_plan_usage()
 RETURNS TABLE(operators bigint, pallets bigint, month_start date, pallets_complete boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 company uuid;
 local_month timestamp := date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires');
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
 select u.company_id into company from public.users u
 where u.id = auth.uid() and u.role = 'logistics_manager' and u.revoked_at is null;
 if company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
 return query select
 (select count(*) from public.users u where u.company_id = company
  and u.role in ('warehouse_operator', 'driver_operator') and u.revoked_at is null),
 (select count(*) from public.plan_pallet_registrations p where p.company_id = company
  and p.registered_at >= (local_month at time zone 'America/Argentina/Buenos_Aires')
  and p.registered_at < ((local_month + interval '1 month') at time zone 'America/Argentina/Buenos_Aires')),
 local_month::date,
 (select t.started_at <= (local_month at time zone 'America/Argentina/Buenos_Aires') from public.plan_usage_tracking t);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_order_delivery_pallets(p_order_id uuid)
 RETURNS TABLE(pallet_id uuid, qr_code text, product_name text, product_sku text, batch_number text, quantity numeric, unit_of_measure text, delivery_outcome text, processed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or public.auth_role() is distinct from 'driver_operator' then return; end if;
  if not exists (
    select 1 from public.dispatch_orders orders
    where orders.id = p_order_id and orders.driver_id = auth.uid()
  ) then return; end if;

  return query
  select pallet.id, pallet.qr_code, product.name, product.sku,
    batch.batch_number, observed.quantity, product.unit_of_measure::text,
    relation.delivery_outcome, relation.delivered_at
  from public.order_pallets relation
  join public.pallets pallet on pallet.id = relation.pallet_id
  cross join lateral jsonb_to_recordset(relation.expected_items) observed("productId" uuid, "batchId" uuid, quantity numeric)
  join public.batches batch on batch.id = observed."batchId"
  join public.products product on product.id = observed."productId" and product.id = batch.product_id and product.company_id = pallet.company_id
  where relation.order_id = p_order_id and relation.expected = true
  order by pallet.qr_code;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_pending_access_requests()
 RETURNS TABLE(request_id uuid, user_id uuid, email text, company_id uuid, company_name text, requested_role text, status text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;

  select profile.company_id into caller_company
  from public.users profile
  where profile.id = auth.uid() and profile.role = 'logistics_manager';

  if caller_company is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;

  return query
  select request.id, request.user_id, account.email::text, request.company_id,
    company.name, request.requested_role, request.status, request.created_at
  from public.access_requests request
  join auth.users account on account.id = request.user_id
  join public.companies company on company.id = request.company_id
  where request.company_id = caller_company and request.status = 'pending'
  order by request.created_at, request.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.manage_manual_warehouse(p_action text, p_code text, p_name text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_company uuid := public.auth_company_id(); v_warehouse public.warehouses%rowtype;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede administrar depósitos.' using errcode = '42501';
  end if;
  if p_code is null or p_code !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$' then
    raise exception 'Código de depósito inválido.' using errcode = '22023';
  end if;
  if p_action in ('create', 'rename') and (p_name is null or pg_catalog.length(pg_catalog.btrim(p_name)) not between 1 and 140) then
    raise exception 'Nombre de depósito inválido.' using errcode = '22023';
  end if;
  if p_action = 'create' then
    if public.erp_company_provider(v_company) is not null then
      raise exception 'Los depósitos se incorporan desde el ERP de la empresa.' using errcode = 'TF116';
    end if;
    insert into public.warehouses(company_id, code, name) values (v_company, p_code, pg_catalog.btrim(p_name));
    return;
  end if;
  if p_action not in ('rename', 'deactivate') or p_action is null then
    raise exception 'Operación inválida.' using errcode = '22023';
  end if;
  select * into v_warehouse from public.warehouses where company_id = v_company and code = p_code for update;
  if not found then raise exception 'Depósito inexistente.' using errcode = 'P0002'; end if;
  if v_warehouse.source_system <> 'trazflow' then
    raise exception 'El depósito está administrado por el ERP.' using errcode = '42501';
  end if;
  if p_action = 'rename' then
    update public.warehouses set name = pg_catalog.btrim(p_name) where id = v_warehouse.id;
  else
    if exists (select 1 from public.pallets p where p.company_id = v_company and p.warehouse_code = p_code
               and p.status in ('in_warehouse', 'assigned')) then
      raise exception 'El depósito contiene pallets en stock.' using errcode = '23514';
    end if;
    update public.warehouses set active = false where id = v_warehouse.id;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.operates_for_distributor(dist_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select exists (
    select 1 from distributor_users du
    join users u on u.id = du.user_id
    where du.distributor_id = dist_id and du.user_id = auth.uid() and u.revoked_at is null
  )) end;
$function$;

CREATE OR REPLACE FUNCTION public.order_belongs_to_auth_company(order_uuid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select exists (
    select 1 from dispatch_orders
    where id = order_uuid and company_id = auth_company_id()
  )) end;
$function$;

CREATE OR REPLACE FUNCTION public.order_pallet_insert_allowed(p_order_id uuid, p_pallet_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select exists (
      select 1 from dispatch_orders orders
      where orders.id = p_order_id
        and orders.company_id = auth_company_id()
        and orders.status = 'draft'
    )
    and exists (
      select 1 from pallets pallet
      where pallet.id = p_pallet_id
        and pallet.company_id = auth_company_id()
        and pallet.status = 'assigned'
    )
    and not pallet_in_active_order(p_pallet_id, p_order_id)) end;
$function$;

CREATE OR REPLACE FUNCTION public.pallet_belongs_to_auth_company(pallet_uuid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select exists (
    select 1 from pallets
    where id = pallet_uuid and company_id = auth_company_id()
  )) end;
$function$;

CREATE OR REPLACE FUNCTION public.pallet_in_active_order(p_pallet_id uuid, p_exclude_order_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when current_setting('role', true) = 'authenticated' and not (select public.mfa_assurance_satisfied()) then null else (select exists (
    select 1
    from order_pallets relation
    join dispatch_orders orders on orders.id = relation.order_id
    where relation.pallet_id = p_pallet_id
      and (p_exclude_order_id is null or relation.order_id <> p_exclude_order_id)
      and orders.company_id = auth_company_id()
      and orders.status in ('draft', 'validating', 'has_discrepancy', 'confirmed')
  )) end;
$function$;

CREATE OR REPLACE FUNCTION public.reactivate_manual_warehouse(p_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_company uuid := public.auth_company_id(); v_warehouse public.warehouses%rowtype;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logística puede administrar depósitos.' using errcode = '42501';
  end if;
  select * into v_warehouse from public.warehouses where company_id = v_company and code = p_code for update;
  if not found then raise exception 'Depósito inexistente.' using errcode = 'P0002'; end if;
  if v_warehouse.source_system <> 'trazflow' then
    raise exception 'El depósito está administrado por el ERP.' using errcode = '42501';
  end if;
  update public.warehouses set active = true where id = v_warehouse.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_delivery_receipt(p_order_id uuid, p_storage_path text, p_file_name text)
 RETURNS TABLE(outcome text, receipt_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.dispatch_orders%rowtype;
  v_object storage.objects%rowtype;
  v_receipt public.order_delivery_receipts%rowtype;
  v_path text := btrim(coalesce(p_storage_path, ''));
  v_name text := left(btrim(coalesce(p_file_name, '')), 200);
  v_type text;
  v_size bigint;
  v_count integer;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or public.auth_role() is distinct from 'driver_operator' then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  if p_order_id is null or v_path = '' or length(v_path) > 400 or v_name = '' then
    return query select 'invalid_input'::text, null::uuid;
    return;
  end if;

  select orders.* into v_order from public.dispatch_orders orders where orders.id = p_order_id for update;
  if not found or v_order.company_id is distinct from public.auth_company_id() then
    return query select 'order_not_found'::text, null::uuid;
    return;
  end if;
  if v_order.driver_id is distinct from auth.uid() then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  if v_order.status not in ('confirmed', 'delivered', 'delivered_with_discrepancy') then
    return query select 'invalid_status'::text, null::uuid;
    return;
  end if;
  if v_path not like v_order.company_id::text || '/' || v_order.id::text || '/%'
     or v_path like '%/../%' or (storage.foldername(v_path))[3] is not null then
    return query select 'invalid_input'::text, null::uuid;
    return;
  end if;

  select receipt.* into v_receipt from public.order_delivery_receipts receipt where receipt.storage_path = v_path;
  if found then
    return query select 'already_registered'::text, v_receipt.id;
    return;
  end if;

  select object.* into v_object from storage.objects object
  where object.bucket_id = 'delivery-receipts' and object.name = v_path;
  if not found then
    return query select 'file_not_found'::text, null::uuid;
    return;
  end if;
  v_type := lower(v_object.metadata->>'mimetype');
  v_size := nullif(v_object.metadata->>'size', '')::bigint;
  if v_type is null
     or v_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf')
     or v_size is null or v_size < 1 or v_size > 10485760 then
    return query select 'invalid_file'::text, null::uuid;
    return;
  end if;

  select count(*) into v_count from public.order_delivery_receipts receipt where receipt.order_id = v_order.id;
  if v_count >= public.delivery_receipts_max_per_order() then
    return query select 'limit_reached'::text, null::uuid;
    return;
  end if;

  insert into public.order_delivery_receipts (company_id, order_id, storage_path, file_name, content_type, size_bytes, uploaded_by)
  values (v_order.company_id, v_order.id, v_path, v_name, v_type, v_size::integer, auth.uid())
  returning * into v_receipt;

  if v_order.external_id is not null then
    insert into public.erp_outbox_events (company_id, event_type, aggregate_id, idempotency_key, payload, created_by)
    values (
      v_order.company_id,
      'delivery_receipt_attached',
      v_receipt.id,
      'delivery-receipt:' || btrim(v_order.external_id) || ':' || v_receipt.id::text,
      jsonb_build_object(
        'contractVersion', 2,
        'idempotencyKey', 'delivery-receipt:' || btrim(v_order.external_id) || ':' || v_receipt.id::text,
        'orderExternalId', btrim(v_order.external_id),
        'dispatchIdempotencyKey', 'dispatch:' || btrim(v_order.external_id),
        'receiptId', v_receipt.id,
        'storagePath', v_receipt.storage_path,
        'fileName', v_receipt.file_name,
        'contentType', v_receipt.content_type,
        'sizeBytes', v_receipt.size_bytes,
        'uploadedAt', to_char(v_receipt.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'uploadedBy', jsonb_build_object('id', auth.uid(), 'name', (select u.name from public.users u where u.id = auth.uid()))
      ),
      auth.uid()
    )
    on conflict do nothing;
  end if;

  return query select 'registered'::text, v_receipt.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reject_access_request(p_request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager_company uuid := public.active_manager_company_id();
  request public.access_requests%rowtype;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if manager_company is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;
  select ar.* into request from public.access_requests ar
    where ar.id = p_request_id and ar.company_id = manager_company for update;
  if not found then
    raise exception 'Solicitud no disponible' using errcode = 'P3811';
  end if;
  if request.status <> 'pending' then
    raise exception 'La solicitud ya no está pendiente' using errcode = 'P3812';
  end if;
  update public.access_requests set status = 'rejected' where id = request.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.restore_operator_access(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager_company uuid := public.active_manager_company_id();
  operator public.users%rowtype;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if manager_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
  select u.* into operator from public.users u
    where u.id = p_user_id and u.company_id = manager_company for update;
  if not found then raise exception 'Operador no disponible' using errcode = 'P3821'; end if;
  if operator.role not in ('warehouse_operator', 'driver_operator') then
    raise exception 'Solo se restaura el acceso de operadores' using errcode = 'P3822';
  end if;
  if operator.revoked_at is null then raise exception 'El acceso no está revocado' using errcode = 'P3824'; end if;
  update public.users set revoked_at = null where id = operator.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_operator_access(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager_company uuid := public.active_manager_company_id();
  operator public.users%rowtype;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if manager_company is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
  select u.* into operator from public.users u
    where u.id = p_user_id and u.company_id = manager_company for update;
  if not found then raise exception 'Operador no disponible' using errcode = 'P3821'; end if;
  if operator.role not in ('warehouse_operator', 'driver_operator') then
    raise exception 'Solo se revoca el acceso de operadores' using errcode = 'P3822';
  end if;
  if operator.revoked_at is not null then raise exception 'El acceso ya está revocado' using errcode = 'P3823'; end if;
  update public.users set revoked_at = now() where id = operator.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_expiration_thresholds(p_critical_days integer, p_caution_days integer, p_upcoming_days integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  manager_company uuid := public.active_manager_company_id();
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if manager_company is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;
  if p_critical_days is null or p_caution_days is null or p_upcoming_days is null
    or p_critical_days < 1 or p_critical_days >= p_caution_days
    or p_caution_days >= p_upcoming_days or p_upcoming_days > 365 then
    raise exception 'Niveles de vencimiento inválidos' using errcode = 'P3901';
  end if;
  update public.companies
  set expiration_critical_days = p_critical_days,
      expiration_caution_days = p_caution_days,
      expiration_upcoming_days = p_upcoming_days
  where id = manager_company;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_assigned_pallet_quantity(p_pallet_id uuid, p_quantity numeric)
 RETURNS TABLE(outcome text, pallet_id uuid, qr_code text, order_id uuid, validation_cleared boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pallet public.pallets%rowtype;
  v_unit text;
  v_order_id uuid;
  v_validated_at timestamptz;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or public.auth_role() is distinct from 'logistics_manager' then
    return query select 'forbidden', null::uuid, null::text, null::uuid, false;
    return;
  end if;

  -- Primero la orden (mismo orden de locks que confirm_dispatch_order: orden y después pallets).
  select relation.order_id into v_order_id
  from public.order_pallets relation
  join public.dispatch_orders orders on orders.id = relation.order_id
  where relation.pallet_id = p_pallet_id
    and relation.expected = true
    and orders.company_id = public.auth_company_id()
    and orders.status = 'draft';

  if v_order_id is not null then
    perform 1 from public.dispatch_orders orders where orders.id = v_order_id for update;
  end if;

  select * into v_pallet
  from public.pallets pallet
  where pallet.id = p_pallet_id
    and pallet.company_id = public.auth_company_id()
  for update;

  if not found then
    return query select 'pallet_not_found', null::uuid, null::text, null::uuid, false;
    return;
  end if;

  -- Revalidado con los locks tomados: la orden sigue en borrador y el pallet sigue asignado a ella.
  if v_order_id is null or v_pallet.status <> 'assigned' or not exists (
    select 1
    from public.order_pallets relation
    join public.dispatch_orders orders on orders.id = relation.order_id
    where relation.order_id = v_order_id and relation.pallet_id = p_pallet_id
      and relation.expected = true and orders.status = 'draft'
  ) then
    return query select 'not_assigned', v_pallet.id, v_pallet.qr_code, null::uuid, false;
    return;
  end if;

  if v_pallet.source_system is distinct from 'trazflow' or (select count(*) from public.pallet_items i where i.pallet_id = v_pallet.id) > 1 then
    return query select 'not_editable', v_pallet.id, v_pallet.qr_code, v_order_id, false;
    return;
  end if;

  select product.unit_of_measure into v_unit
  from public.batches batch
  join public.products product on product.id = batch.product_id
  where batch.id = v_pallet.batch_id;

  if public.erp_sync_quantity_problem(p_quantity, v_unit, false) is not null then
    return query select 'invalid_quantity', v_pallet.id, v_pallet.qr_code, v_order_id, false;
    return;
  end if;

  -- Guardar sin cambiar la cantidad no borra la validación.
  if v_pallet.quantity = p_quantity then
    return query select 'unchanged', v_pallet.id, v_pallet.qr_code, v_order_id, false;
    return;
  end if;

  select relation.validated_at into v_validated_at
  from public.order_pallets relation
  where relation.order_id = v_order_id and relation.pallet_id = v_pallet.id;

  update public.pallets set quantity = p_quantity where id = v_pallet.id;

  if v_validated_at is not null then
    update public.order_pallets
    set validated_at = null,
        validated_by = null,
        detected_at_dispatch = false
    where order_pallets.order_id = v_order_id and order_pallets.pallet_id = v_pallet.id;
  end if;

  return query select 'updated', v_pallet.id, v_pallet.qr_code, v_order_id, v_validated_at is not null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_location_capacity(p_location_id uuid, p_capacity integer, p_expected_capacity integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_company uuid := public.auth_company_id(); v_existing integer;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if auth.uid() is null or v_company is null or public.auth_role() is distinct from 'logistics_manager' then
    raise exception 'Solo logistica puede configurar capacidad.' using errcode = '42501';
  end if;
  select capacity into v_existing from public.warehouse_locations
    where id = p_location_id and company_id = v_company for update;
  if not found then raise exception 'La ubicacion no existe.' using errcode = 'PT404'; end if;
  if v_existing is distinct from p_expected_capacity then
    raise exception 'La capacidad cambio. Actualiza los datos.' using errcode = '40001';
  end if;
  update public.warehouse_locations set capacity = p_capacity where id = p_location_id and company_id = v_company;
end;
$function$;

CREATE OR REPLACE FUNCTION public.validate_order_pallet_items(p_order_id uuid, p_qr_code text, p_items jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(outcome text, pallet_id uuid, qr_code text, product_name text, product_sku text, batch_number text, validated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.pallets; relation public.order_pallets; observed jsonb; result record;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if public.auth_role() is distinct from 'warehouse_operator' then
    return query select 'forbidden', null::uuid, null::text, null::text, null::text, null::text, null::timestamptz; return;
  end if;
  perform 1 from public.dispatch_orders o where o.id = p_order_id and o.company_id = public.auth_company_id() and o.status = 'draft' for update;
  if not found then return query select 'order_not_found', null::uuid, null::text, null::text, null::text, null::text, null::timestamptz; return; end if;
  select * into p from public.pallets where pallets.qr_code = btrim(p_qr_code) and company_id = public.auth_company_id() for update;
  select * into relation from public.order_pallets op where op.order_id = p_order_id and op.pallet_id = p.id and op.expected for update;
  if found then
    if p_items is null and jsonb_array_length(relation.expected_items) > 1 then
      return query select 'content_required', p.id, p.qr_code, null::text, null::text, null::text, null::timestamptz; return;
    end if;
    observed := case when p_items is null then relation.expected_items else public.normalize_pallet_observations(p_items) end;
    if observed is null or observed <> relation.expected_items or public.pallet_content_snapshot(p.id) <> relation.expected_items then
      update public.order_pallets op set dispatch_items = null, validated_at = null,
        validated_by = null, detected_at_dispatch = false where op.order_id = p_order_id and op.pallet_id = p.id;
      insert into public.traceability_events(company_id, pallet_id, order_id, event_type, user_id, details)
        values (p.company_id, p.id, p_order_id, 'dispatch_discrepancy', auth.uid(),
          jsonb_build_object('type', 'content_mismatch', 'qr_code', p.qr_code, 'expected_items', relation.expected_items, 'detected_items', p_items));
      return query select 'content_mismatch', p.id, p.qr_code, null::text, null::text, null::text, null::timestamptz; return;
    end if;
  end if;
  select * into result from public.validate_order_pallet_legacy(p_order_id, p_qr_code);
  if result.outcome = 'validated' then
    update public.order_pallets op set dispatch_items = observed where op.order_id = p_order_id and op.pallet_id = p.id;
  end if;
  return query select result.outcome, result.pallet_id, result.qr_code, result.product_name, result.product_sku, result.batch_number, result.validated_at;
end;
$function$;
