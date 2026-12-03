-- TRZ-15: lectura inmutable por sesión; las escrituras solo pasan por RPC autorizadas.
create table public.inventory_count_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  warehouse_code text not null,
  location_id uuid,
  started_by uuid not null references auth.users(id),
  started_at timestamptz not null,
  captured_at timestamptz not null,
  closed_at timestamptz,
  closed_by uuid references auth.users(id),
  foreign key (company_id, warehouse_code) references public.warehouses(company_id, code),
  foreign key (company_id, location_id) references public.warehouse_locations(company_id, id),
  check ((closed_at is null) = (closed_by is null))
);
create index inventory_count_sessions_company_idx on public.inventory_count_sessions(company_id, started_at desc, id);

create table public.inventory_count_items (
  session_id uuid not null references public.inventory_count_sessions(id) on delete cascade,
  pallet_id uuid not null,
  expected boolean not null,
  snapshot jsonb not null,
  scanned_snapshot jsonb,
  scanned_at timestamptz,
  scanned_by uuid references auth.users(id),
  final_classification text check (final_classification in ('matched','pending','different')),
  final_review boolean,
  primary key (session_id, pallet_id),
  check ((scanned_at is null) = (scanned_by is null)),
  check ((scanned_at is null) = (scanned_snapshot is null)),
  check (expected or scanned_at is not null)
);

alter table public.inventory_count_sessions enable row level security;
alter table public.inventory_count_items enable row level security;
revoke all on public.inventory_count_sessions, public.inventory_count_items from public, anon, authenticated, service_role;
grant select on public.inventory_count_sessions, public.inventory_count_items to authenticated;
create policy inventory_count_sessions_read on public.inventory_count_sessions for select to authenticated
  using (company_id = (select public.auth_company_id()) and (select public.auth_role()) in ('warehouse_operator','logistics_manager'));
create policy inventory_count_items_read on public.inventory_count_items for select to authenticated
  using (exists (select 1 from public.inventory_count_sessions s where s.id = session_id));
create policy inventory_count_sessions_mfa on public.inventory_count_sessions as restrictive for all to authenticated
  using ((select public.mfa_assurance_satisfied())) with check ((select public.mfa_assurance_satisfied()));
create policy inventory_count_items_mfa on public.inventory_count_items as restrictive for all to authenticated
  using ((select public.mfa_assurance_satisfied())) with check ((select public.mfa_assurance_satisfied()));

-- Helper interno: todos los valores provienen de las tablas de la misma empresa.
create function public.inventory_count_pallet_snapshot(p_company uuid, p_pallet uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'qrCode', p.qr_code, 'status', p.status,
    'currentLocation', p.current_location, 'currentLocationId', p.current_location_id,
    'warehouseCode', p.warehouse_code, 'productName', '', 'productSku', '', 'batchNumber', '',
    'quantity', null, 'unitOfMeasure', 'unidades',
    'contents', coalesce((select jsonb_agg(jsonb_build_object(
      'itemId', c.item_id, 'palletId', c.pallet_id, 'companyId', c.company_id,
      'batchId', c.batch_id, 'batchNumber', c.batch_number, 'expirationDate', c.expiration_date,
      'productId', c.product_id, 'productName', c.product_name, 'productSku', c.product_sku,
      'unitOfMeasure', c.unit_of_measure, 'quantity', c.quantity, 'lotSourceSystem', c.lot_source_system
    ) order by c.item_id) from public.pallet_contents c where c.company_id = p_company and c.pallet_id = p.id), '[]'::jsonb)
  ) from public.pallets p where p.company_id = p_company and p.id = p_pallet;
$$;
revoke all on function public.inventory_count_pallet_snapshot(uuid, uuid) from public, anon, authenticated, service_role;

create function public.inventory_count_start(p_warehouse text, p_location uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_session uuid; v_reference timestamptz;
begin
  if not (select public.mfa_assurance_satisfied()) or auth.uid() is null then raise exception 'Sin autorización MFA' using errcode='42501'; end if;
  v_company := public.auth_company_id();
  if v_company is null or public.auth_role() not in ('warehouse_operator','logistics_manager') or public.auth_role() is null then raise exception 'Sin permiso' using errcode='42501'; end if;
  if not exists (select 1 from public.warehouses w where w.company_id=v_company and w.code=p_warehouse) then raise exception 'Depósito inválido' using errcode='22023'; end if;
  if p_location is not null and not exists (select 1 from public.warehouse_locations l where l.company_id=v_company and l.warehouse_code=p_warehouse and l.id=p_location) then raise exception 'Ubicación inválida' using errcode='22023'; end if;
  v_reference := clock_timestamp();
  insert into public.inventory_count_sessions(company_id,warehouse_code,location_id,started_by,started_at,captured_at)
    values(v_company,p_warehouse,p_location,auth.uid(),v_reference,v_reference) returning id into v_session;
  -- Un único INSERT ... SELECT observa una instantánea MVCC para todo el conjunto.
  insert into public.inventory_count_items(session_id,pallet_id,expected,snapshot)
    select v_session,p.id,true,public.inventory_count_pallet_snapshot(v_company,p.id)
    from public.pallets p where p.company_id=v_company and p.warehouse_code=p_warehouse
      and p.status in ('in_warehouse','assigned') and (p_location is null or p.current_location_id=p_location);
  update public.inventory_count_sessions set captured_at=clock_timestamp() where id=v_session;
  return v_session;
end;
$$;

create function public.inventory_count_scan(p_session uuid, p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.inventory_count_sessions%rowtype; p public.pallets%rowtype; v_snapshot jsonb;
begin
  if not (select public.mfa_assurance_satisfied()) or auth.uid() is null or public.auth_company_id() is null or public.auth_role() is null or public.auth_role() not in ('warehouse_operator','logistics_manager') then raise exception 'Sin permiso' using errcode='42501'; end if;
  select * into s from public.inventory_count_sessions where id=p_session and company_id=public.auth_company_id() for update;
  if not found then raise exception 'Inventario no disponible' using errcode='P0002'; end if;
  if s.closed_at is not null then raise exception 'Inventario cerrado' using errcode='55000'; end if;
  if p_code is null or length(btrim(p_code)) not between 1 and 512 then raise exception 'Código inválido' using errcode='22023'; end if;
  select * into p from public.pallets where company_id=s.company_id and qr_code=btrim(p_code);
  if not found then return 'unknown'; end if;
  if p.warehouse_code is distinct from s.warehouse_code then return 'other_warehouse'; end if;
  if p.status not in ('in_warehouse','assigned') then return 'not_in_warehouse'; end if;
  if exists(select 1 from public.inventory_count_items where session_id=s.id and pallet_id=p.id and scanned_at is not null) then return 'duplicate'; end if;
  v_snapshot := public.inventory_count_pallet_snapshot(s.company_id,p.id);
  insert into public.inventory_count_items(session_id,pallet_id,expected,snapshot,scanned_snapshot,scanned_at,scanned_by)
    values(s.id,p.id,false,v_snapshot,v_snapshot,clock_timestamp(),auth.uid())
    on conflict(session_id,pallet_id) do update set scanned_snapshot=excluded.scanned_snapshot, scanned_at=excluded.scanned_at, scanned_by=excluded.scanned_by;
  return 'saved';
end;
$$;

create function public.inventory_count_close(p_session uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.inventory_count_sessions%rowtype;
begin
  if not (select public.mfa_assurance_satisfied()) or auth.uid() is null or public.auth_company_id() is null or public.auth_role() is null or public.auth_role() not in ('warehouse_operator','logistics_manager') then raise exception 'Sin permiso' using errcode='42501'; end if;
  select * into s from public.inventory_count_sessions where id=p_session and company_id=public.auth_company_id() for update;
  if not found then raise exception 'Inventario no disponible' using errcode='P0002'; end if;
  if s.closed_at is not null then return 'already_closed'; end if;
  update public.inventory_count_items i set
    final_classification = case when i.scanned_at is null then 'pending' when not i.expected then 'different' when s.location_id is not null and (i.scanned_snapshot->>'currentLocationId') is distinct from s.location_id::text then 'different' else 'matched' end,
    final_review = (not i.expected or (s.location_id is not null and i.scanned_at is not null and (i.scanned_snapshot->>'currentLocationId') is distinct from s.location_id::text)
      or not exists (select 1 from public.pallets p where p.id=i.pallet_id and p.company_id=s.company_id and p.status::text=i.snapshot->>'status' and p.warehouse_code is not distinct from i.snapshot->>'warehouseCode' and p.current_location_id::text is not distinct from i.snapshot->>'currentLocationId')
      or exists (select 1 from public.traceability_events e where e.company_id=s.company_id and e.pallet_id=i.pallet_id and e.created_at>=s.started_at and e.event_type in ('location_assigned','location_changed','pallet_returned','reception','delivery_confirmed'))
      or exists (select 1 from public.movements m join public.pallets p on p.id=m.pallet_id and p.company_id=s.company_id where m.pallet_id=i.pallet_id and m.created_at>=s.started_at))
  where i.session_id=s.id;
  update public.inventory_count_sessions set closed_at=clock_timestamp(),closed_by=auth.uid() where id=s.id;
  return 'closed';
end;
$$;
revoke all on function public.inventory_count_start(text,uuid), public.inventory_count_scan(uuid,text), public.inventory_count_close(uuid) from public, anon, authenticated, service_role;
grant execute on function public.inventory_count_start(text,uuid), public.inventory_count_scan(uuid,text), public.inventory_count_close(uuid) to authenticated;
