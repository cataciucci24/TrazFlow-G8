-- US23: decisión reutilizable para la política de MFA opcional.
-- No cambia políticas ni protege datos por sí sola.
create function public.mfa_assurance_satisfied()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_user_id uuid;
  v_aal text;
begin
  v_claims := auth.jwt();
  if jsonb_typeof(v_claims) is distinct from 'object'
    or v_claims ->> 'role' is distinct from 'authenticated'
    or jsonb_typeof(v_claims -> 'sub') is distinct from 'string'
    or jsonb_typeof(v_claims -> 'aal') is distinct from 'string' then
    return false;
  end if;

  v_user_id := (v_claims ->> 'sub')::uuid;
  v_aal := v_claims ->> 'aal';
  if v_aal not in ('aal1', 'aal2') then
    return false;
  end if;

  -- Una identidad inexistente tampoco debe ser tratada como usuario sin MFA.
  if not exists (select 1 from auth.users u where u.id = v_user_id) then
    return false;
  end if;

  return v_aal = 'aal2' or not exists (
    select 1 from auth.mfa_factors f
    where f.user_id = v_user_id and f.status = 'verified'
  );
exception
  -- Claims corruptas o fallos de lectura nunca conceden acceso.
  when others then return false;
end;
$$;

revoke all on function public.mfa_assurance_satisfied() from public, anon, authenticated, service_role;
grant execute on function public.mfa_assurance_satisfied() to authenticated;
