-- Estas lecturas SECURITY DEFINER evitan RLS: rechazar explícitamente una
-- sesión humana que todavía no cumple MFA. El service_role conserva el
-- comportamiento previo y las validaciones de identidad y empresa existentes.
create or replace function public.get_expiration_thresholds()
returns table(critical_days integer, caution_days integer, upcoming_days integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and current_setting('role', true) is distinct from 'service_role'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  return query
    select c.expiration_critical_days, c.expiration_caution_days, c.expiration_upcoming_days
    from public.companies c where c.id = public.auth_company_id();
end;
$$;

create or replace function public.get_company_subscription_access()
returns table(canceled_at timestamptz, access_until date, ended boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and current_setting('role', true) is distinct from 'service_role'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  return query
    select p.canceled_at, p.access_until,
      p.access_until is not null and (now() at time zone 'America/Argentina/Buenos_Aires')::date > p.access_until
    from public.users u join public.company_plans p on p.company_id = u.company_id
    where u.id = auth.uid() and u.revoked_at is null;
end;
$$;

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
      and p.qr_code = btrim(p_qr_code)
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
