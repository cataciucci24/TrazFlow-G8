-- The same unique index arbitrates collisions between canonical and external
-- codes, including concurrent pallet creation and external association.
create function public.pallet_scan_trim(p_code text)
returns text language sql immutable strict set search_path = '' as $$
  select btrim(p_code, U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;
revoke all on function public.pallet_scan_trim(text) from public, anon, authenticated, service_role;

alter table public.pallets add constraint pallets_company_id_id_key unique (company_id, id);

create table public.pallet_scan_codes (
  company_id uuid not null,
  pallet_id uuid not null,
  kind text not null check (kind in ('canonical', 'external')),
  code_value text collate "C" not null,
  code_key text collate "C" generated always as (
    case when kind = 'external' then public.pallet_scan_trim(code_value) else code_value end
  ) stored,
  symbology text check (symbology in ('QR', 'CODE_128', 'PDF_417', 'EAN_13', 'EAN_8', 'OTHER')),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid,
  primary key (company_id, code_key),
  unique (company_id, code_value),
  foreign key (company_id, pallet_id) references public.pallets(company_id, id)
    on update restrict on delete cascade,
  check (kind <> 'external' or (created_by is not null and length(code_value) <= 512 and public.pallet_scan_trim(code_value) <> ''))
);
create unique index pallet_scan_codes_one_per_kind on public.pallet_scan_codes (pallet_id, kind);

alter table public.pallet_scan_codes enable row level security;
revoke all on public.pallet_scan_codes from public, anon, authenticated, service_role;
grant select on public.pallet_scan_codes to authenticated;
create policy pallet_scan_codes_read on public.pallet_scan_codes for select to authenticated
using (kind = 'external' and company_id = (select public.auth_company_id())
  and (select public.auth_role()) = 'logistics_manager'
  and (select public.mfa_assurance_satisfied()));

-- The migration holds the pallets lock from ALTER TABLE through backfill.
insert into public.pallet_scan_codes (company_id, pallet_id, kind, code_value)
select company_id, id, 'canonical', qr_code from public.pallets;

create function public.register_canonical_pallet_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.pallet_scan_codes (company_id, pallet_id, kind, code_value)
    values (new.company_id, new.id, 'canonical', new.qr_code);
  return new;
end;
$$;
revoke all on function public.register_canonical_pallet_code() from public, anon, authenticated, service_role;
create trigger register_canonical_pallet_code after insert on public.pallets
for each row execute function public.register_canonical_pallet_code();

-- No FK on the audit records so they survive pallet or account deletion.
create table public.pallet_scan_code_audit (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  pallet_id uuid not null,
  code_value text not null,
  symbology text,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  previous_code_value text,
  previous_symbology text,
  changed_at timestamptz not null default clock_timestamp(),
  changed_by uuid
);
alter table public.pallet_scan_code_audit enable row level security;
revoke all on public.pallet_scan_code_audit from public, anon, authenticated, service_role;

create function public.audit_external_pallet_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  association public.pallet_scan_codes%rowtype;
begin
  if tg_op = 'DELETE' then association := old; else association := new; end if;
  if association.kind = 'external' then
    insert into public.pallet_scan_code_audit (
      company_id, pallet_id, code_value, symbology, operation, previous_code_value, previous_symbology, changed_by
    ) values (
      association.company_id, association.pallet_id, association.code_value, association.symbology, tg_op,
      case when tg_op = 'UPDATE' then old.code_value end,
      case when tg_op = 'UPDATE' then old.symbology end,
      auth.uid()
    );
  end if;
  return null;
end;
$$;
revoke all on function public.audit_external_pallet_code() from public, anon, authenticated, service_role;
create trigger audit_external_pallet_code after insert or update or delete on public.pallet_scan_codes
for each row execute function public.audit_external_pallet_code();


create function public.associate_external_pallet_code(p_pallet_id uuid, p_code text, p_symbology text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  target public.pallets%rowtype;
begin
  if auth.uid() is null or public.auth_role() is distinct from 'logistics_manager'
    or not (select public.mfa_assurance_satisfied()) then
    raise exception 'Sin permiso para asociar códigos de pallets' using errcode = '42501';
  end if;
  if p_code is null or length(p_code) not between 1 and 512 or public.pallet_scan_trim(p_code) = ''
    or (p_symbology is not null and p_symbology not in ('QR', 'CODE_128', 'PDF_417', 'EAN_13', 'EAN_8', 'OTHER')) then
    raise exception 'Código o formato inválido' using errcode = '22023';
  end if;
  select * into target from public.pallets
    where id = p_pallet_id and company_id = public.auth_company_id()
    for key share;
  if not found then
    raise exception 'El pallet no está disponible' using errcode = 'P0002';
  end if;
  -- Legacy mutations resolve the canonical value after btrim().
  if target.qr_code <> public.pallet_scan_trim(target.qr_code) then
    raise exception 'El código canónico no admite esta asociación' using errcode = '22023';
  end if;
  insert into public.pallet_scan_codes (company_id, pallet_id, kind, code_value, symbology, created_by)
    values (target.company_id, target.id, 'external', p_code, p_symbology, auth.uid());
end;
$$;
revoke all on function public.associate_external_pallet_code(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.associate_external_pallet_code(uuid, text, text) to authenticated;

-- Internal helper. Preserve exact external bytes and the existing trimmed QR lookup.
create function public.pallet_scan_canonical_code(p_company uuid, p_code text)
returns text language sql stable set search_path = '' as $$
  select p.qr_code
  from public.pallet_scan_codes c
  join public.pallets p on p.id = c.pallet_id and p.company_id = c.company_id
  where c.company_id = p_company and c.code_key = public.pallet_scan_trim(p_code)
    and (c.kind = 'canonical' or c.code_value = p_code);
$$;
revoke all on function public.pallet_scan_canonical_code(uuid, text) from public, anon, authenticated, service_role;

-- Read-only resolution for the controls that must select a pallet before acting.
create function public.resolve_pallet_scan(p_code text)
returns table(pallet_id uuid, qr_code text) language sql stable security definer set search_path = '' as $$
  select p.id, p.qr_code from public.pallets p
  where p.company_id = public.auth_company_id()
    and length(p_code) between 1 and 512
    and (select public.mfa_assurance_satisfied())
    and p.qr_code = public.pallet_scan_canonical_code(public.auth_company_id(), p_code)
    and (public.auth_role() in ('warehouse_operator', 'logistics_manager')
      or (public.auth_role() = 'driver_operator' and exists (
        select 1 from public.order_pallets op
        join public.dispatch_orders o on o.id = op.order_id
        where op.pallet_id = p.id and o.company_id = p.company_id and o.driver_id = auth.uid()
      )));
$$;
revoke all on function public.resolve_pallet_scan(text) from public, anon, authenticated, service_role;
grant execute on function public.resolve_pallet_scan(text) to authenticated;

create or replace function public.get_pallet_scan_details(p_qr_code text)
returns table(qr_code text, product_name text, product_sku text, batch_number text,
  quantity numeric, unit_of_measure text, physical_location text, last_event_type text,
  last_event_at timestamptz, actor_name text, actor_role text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and current_setting('role', true) is distinct from 'service_role'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  return query
    select p.qr_code, content.product_name, content.product_sku, content.batch_number,
      content.quantity, content.unit_of_measure::text,
      case when location.id is not null then location.warehouse_code || ' / ' || location.code
        else p.current_location end,
      event.event_type::text, event.created_at, actor.name, actor.role::text
    from public.users caller
    join public.pallets p on p.company_id = caller.company_id
    join public.pallet_contents content on content.pallet_id = p.id and content.company_id = caller.company_id
    left join public.warehouse_locations location
      on location.id = p.current_location_id and location.company_id = caller.company_id
    left join lateral (
      select e.event_type, e.created_at, e.user_id
      from public.traceability_events e
      where e.pallet_id = p.id and e.company_id = caller.company_id
      order by e.created_at desc, e.id desc limit 1
    ) event on true
    left join public.users actor on actor.id = event.user_id and actor.company_id = caller.company_id
    where caller.id = auth.uid() and caller.revoked_at is null
      and length(btrim(p_qr_code)) between 1 and 512
      and p.qr_code = public.pallet_scan_canonical_code(caller.company_id, p_qr_code)
      and (
        caller.role in ('warehouse_operator', 'logistics_manager')
        or (caller.role = 'driver_operator' and exists (
          select 1 from public.order_pallets op
          join public.dispatch_orders orders on orders.id = op.order_id
          where op.pallet_id = p.id and orders.company_id = caller.company_id
            and orders.driver_id = caller.id
        ))
      );
end;
$$;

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
  p_qr_code := coalesce(public.pallet_scan_canonical_code(public.auth_company_id(), p_qr_code), public.pallet_scan_trim(p_qr_code));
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
  p_qr_code := coalesce(public.pallet_scan_canonical_code(public.auth_company_id(), p_qr_code), public.pallet_scan_trim(p_qr_code));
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
  select * into p from public.pallets pallet where pallet.qr_code = public.pallet_scan_canonical_code(caller.company_id, p_qr_code)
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

create function public.inventory_count_scan_result(p_session uuid, p_code text)
returns table(outcome text, scanned_pallet_id uuid) language plpgsql security definer set search_path = '' as $$
declare s public.inventory_count_sessions%rowtype; p public.pallets%rowtype; v_snapshot jsonb;
begin
  if not (select public.mfa_assurance_satisfied()) or auth.uid() is null or public.auth_company_id() is null or public.auth_role() is null or public.auth_role() not in ('warehouse_operator','logistics_manager') then raise exception 'Sin permiso' using errcode='42501'; end if;
  select * into s from public.inventory_count_sessions where id=p_session and company_id=public.auth_company_id() for update;
  if not found then raise exception 'Inventario no disponible' using errcode='P0002'; end if;
  if s.closed_at is not null then raise exception 'Inventario cerrado' using errcode='55000'; end if;
  if p_code is null or length(btrim(p_code)) not between 1 and 512 then raise exception 'Código inválido' using errcode='22023'; end if;
  select * into p from public.pallets where company_id=s.company_id and qr_code=public.pallet_scan_canonical_code(s.company_id,p_code) for share;
  if not found then return query select 'unknown'::text, null::uuid; return; end if;
  if p.warehouse_code is distinct from s.warehouse_code then return query select 'other_warehouse'::text, null::uuid; return; end if;
  if p.status not in ('in_warehouse','assigned') then return query select 'not_in_warehouse'::text, null::uuid; return; end if;
  if exists(select 1 from public.inventory_count_items where session_id=s.id and pallet_id=p.id and scanned_at is not null) then return query select 'duplicate'::text, null::uuid; return; end if;
  v_snapshot := public.inventory_count_pallet_snapshot(s.company_id,p.id);
  insert into public.inventory_count_items(session_id,pallet_id,expected,snapshot,scanned_snapshot,scanned_at,scanned_by)
    values(s.id,p.id,false,v_snapshot,v_snapshot,clock_timestamp(),auth.uid())
    on conflict(session_id,pallet_id) do update set scanned_snapshot=excluded.scanned_snapshot, scanned_at=excluded.scanned_at, scanned_by=excluded.scanned_by;
  return query select 'saved'::text, p.id;
end;
$$;

revoke all on function public.inventory_count_scan_result(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.inventory_count_scan_result(uuid, text) to authenticated;

-- Preserve the published scalar RPC for existing integrations.
create or replace function public.inventory_count_scan(p_session uuid, p_code text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  return (select r.outcome from public.inventory_count_scan_result(p_session, p_code) r);
end;
$$;
