-- Bloqueo breve del pallet: valida y captura la misma versión durante el escaneo.
create or replace function public.inventory_count_scan(p_session uuid, p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.inventory_count_sessions%rowtype; p public.pallets%rowtype; v_snapshot jsonb;
begin
  if not (select public.mfa_assurance_satisfied()) or auth.uid() is null or public.auth_company_id() is null or public.auth_role() is null or public.auth_role() not in ('warehouse_operator','logistics_manager') then raise exception 'Sin permiso' using errcode='42501'; end if;
  select * into s from public.inventory_count_sessions where id=p_session and company_id=public.auth_company_id() for update;
  if not found then raise exception 'Inventario no disponible' using errcode='P0002'; end if;
  if s.closed_at is not null then raise exception 'Inventario cerrado' using errcode='55000'; end if;
  if p_code is null or length(btrim(p_code)) not between 1 and 512 then raise exception 'Código inválido' using errcode='22023'; end if;
  select * into p from public.pallets where company_id=s.company_id and qr_code=btrim(p_code) for share;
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
