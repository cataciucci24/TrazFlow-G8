-- TRZ-74: volver a enviar una solicitud de acceso rechazada.
-- La solicitud sigue siendo una sola por cuenta; cada rechazo queda guardado aparte.
create table public.access_request_rejections (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.access_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Qué se había pedido: al reenviar, access_requests cambia de empresa, rol y fecha.
  company_id uuid not null references public.companies(id),
  requested_role text not null,
  requested_at timestamptz not null,
  -- Nulos solo en rechazos anteriores a TRZ-74 (no se registraban) o si se borró al responsable.
  rejected_by uuid references public.users(id) on delete set null,
  rejected_at timestamptz
);
create index access_request_rejections_user_idx on public.access_request_rejections (user_id);
create index access_request_rejections_request_idx on public.access_request_rejections (request_id);
create index access_request_rejections_company_idx on public.access_request_rejections (company_id);
create index access_request_rejections_rejected_by_idx on public.access_request_rejections (rejected_by);

insert into public.access_request_rejections (request_id, user_id, company_id, requested_role, requested_at)
select id, user_id, company_id, requested_role, created_at
from public.access_requests where status = 'rejected';

alter table public.access_request_rejections enable row level security;
revoke all on public.access_request_rejections from public, anon, authenticated;
-- El dueño cuenta sus rechazos, pero no ve quién lo rechazó. Nadie escribe desde el cliente.
grant select (id, user_id) on public.access_request_rejections to authenticated;
create policy "read own rejections" on public.access_request_rejections
  for select to authenticated using (user_id = (select auth.uid()));
create policy trz30_mfa_authenticated on public.access_request_rejections
  as restrictive for all to authenticated
  using ((select public.mfa_assurance_satisfied()))
  with check ((select public.mfa_assurance_satisfied()));

-- Igual que en TRZ-30, más el registro del rechazo.
create or replace function public.reject_access_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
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
  insert into public.access_request_rejections
    (request_id, user_id, company_id, requested_role, requested_at, rejected_by, rejected_at)
    values (request.id, request.user_id, request.company_id, request.requested_role, request.created_at, auth.uid(), now());
  update public.access_requests set status = 'rejected' where id = request.id;
end;
$function$;

create function public.resubmit_access_request(p_company_id uuid, p_requested_role text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  -- Solicitudes en total por cuenta. Mantener igual a MAX_ACCESS_REQUESTS (src/lib/access-requests/resubmission.ts).
  max_requests constant integer := 3;
  v_uid uuid := auth.uid();
  request public.access_requests%rowtype;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;

  -- Primero la solicitud y después la cuenta: el mismo orden que approve_access_request.
  select ar.* into request from public.access_requests ar where ar.user_id = v_uid for update;
  if not found or request.status <> 'rejected' then
    raise exception 'La solicitud no está rechazada' using errcode = 'P7401';
  end if;
  -- create_company_with_manager bloquea esta misma fila: no pueden ganar las dos a la vez.
  perform 1 from auth.users a where a.id = v_uid for update;
  if exists (select 1 from public.users u where u.id = v_uid) then
    raise exception 'El usuario ya tiene perfil operativo' using errcode = 'P7402';
  end if;
  if (select count(*) from public.access_request_rejections r where r.user_id = v_uid) >= max_requests then
    raise exception 'Se alcanzó el límite de solicitudes' using errcode = 'P7403';
  end if;
  if p_requested_role is null or p_requested_role not in ('warehouse_operator', 'driver_operator')
     or not exists (select 1 from public.companies c where c.id = p_company_id) then
    raise exception 'Empresa o rol inválido' using errcode = 'P7404';
  end if;

  update public.access_requests
    set company_id = p_company_id, requested_role = p_requested_role, status = 'pending', created_at = now()
    where id = request.id;
end;
$function$;
revoke all on function public.resubmit_access_request(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.resubmit_access_request(uuid, text) to authenticated;
