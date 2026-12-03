-- TRZ-30: evaluar el control MFA antes de los helpers internos del outbox.

CREATE OR REPLACE FUNCTION public.erp_outbox_claim(p_limit integer DEFAULT 10, p_aggregate_id uuid DEFAULT NULL::uuid, p_company_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, idempotency_key text, payload jsonb, attempts integer, company_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid;
  v_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_actor := public.erp_outbox_actor_company();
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
  v_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_company := public.erp_outbox_actor_company();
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
  v_driver uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_driver := public.erp_outbox_driver_actor();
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
  v_driver uuid;
  v_status text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_driver := public.erp_outbox_driver_actor();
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
  v_driver uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_driver := public.erp_outbox_driver_actor();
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
  v_company uuid;
  v_status text;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_company := public.erp_outbox_actor_company();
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
  v_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_company := public.erp_outbox_actor_company();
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
  v_company uuid;
begin
  if current_setting('role', true) = 'authenticated'
     and not (select public.mfa_assurance_satisfied()) then
    raise exception 'Se requiere completar la verificación MFA' using errcode = '42501';
  end if;
  v_company := public.erp_outbox_actor_company();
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
