-- Return the same not-found response for absent and foreign locations.
-- PT404 maps to HTTP 404 in PostgREST; preserve the existing authorization and lock.
create or replace function public.update_location_capacity(p_location_id uuid, p_capacity integer, p_expected_capacity integer)
returns void language plpgsql security definer set search_path = '' as $$
declare v_company uuid := public.auth_company_id(); v_existing integer;
begin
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
$$;
