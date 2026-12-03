-- US23, etapa 2.2: políticas restrictivas adicionales. Las políticas permisivas
-- existentes siguen decidiendo qué empresa, rol y operación están autorizados.
-- Una subconsulta escalar sin correlación permite evaluar el helper una vez
-- por sentencia, en vez de repetirlo para cada fila.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'access_requests', 'batches', 'company_payments', 'company_plans',
    'delivery_discrepancies', 'dispatch_notes', 'dispatch_order_lines',
    'dispatch_orders', 'distributor_batch_stocks', 'distributor_product_stocks',
    'distributor_users', 'distributors', 'driver_vehicles',
    'erp_company_settings', 'erp_outbox_events', 'erp_outbox_retry_requests',
    'erp_stock_balances', 'erp_sync_runs', 'erp_warehouse_mappings',
    'movements', 'order_delivery_receipts', 'order_notifications',
    'order_pallets', 'pallet_items', 'pallets', 'products',
    'traceability_events', 'users', 'warehouse_locations', 'warehouses'
  ] loop
    execute format(
      'create policy trz30_mfa_authenticated on public.%I as restrictive for all to authenticated using ((select public.mfa_assurance_satisfied())) with check ((select public.mfa_assurance_satisfied()))',
      v_table
    );
  end loop;
end;
$$;

-- subscription_plans es el catálogo utilizado durante el registro.
-- companies no tiene políticas permisivas; company_plan_change_requests,
-- erp_company_credentials, plan_pallet_registrations, plan_usage_tracking y
-- stock_import_rows no tienen acceso directo para authenticated. La vista
-- pallet_contents es security_invoker y hereda la RLS de sus tablas base.
-- Los procesos service_role conservan su acceso y sus verificaciones propias.
