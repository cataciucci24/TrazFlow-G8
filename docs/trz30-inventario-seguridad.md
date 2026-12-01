# Inventario efectivo local TRZ-30

## Aplicación y verificación local

El proxy y la capa de sesión consultan Auth y verifican el JWT; si existe un factor verificado y la sesión es AAL1, redirigen a `/auth/verify`. Las acciones y descargas que consultan el perfil pasan por el mismo control. `/dashboard/security` permite activar TOTP con QR o clave manual y eliminar un factor tras verificar un código. La baja exige un challenge inmediato en la aplicación, pero Supabase no garantiza que su endpoint directo imponga una ventana de cinco minutos. La interfaz limita el alta a un autenticador; no existe una garantía atómica entre pestañas simultáneas.

El logout usa `scope: local`; los JWT ya emitidos pueden permanecer válidos hasta su expiración. La persistencia depende de las cookies y de la configuración del navegador. No se implementó vencimiento personalizado de 30 días. El procedimiento de recuperación de cuenta debe definirse antes de producción.

En comprobantes, el navegador sube al bucket privado `delivery-receipts` y el outbox descarga mediante el cliente de servidor correspondiente. No se encontró generación de URL firmada en ese flujo; si se incorpora, la URL y las respuestas cacheadas tienen las limitaciones descritas abajo.

Para probar en local: iniciar Supabase con TOTP habilitado y la aplicación, ingresar con una cuenta con perfil y suscripción vigentes, abrir **Seguridad personal**, activar la aplicación autenticadora y verificar un código. Cerrar sesión y volver a ingresar para probar el challenge; desde Seguridad se puede desactivar mediante un código nuevo. Para la prueba automatizada con Auth local: `npx playwright test --project=mfa`. Si se usa Chrome ya instalado, anteponer `TRAZFLOW_PLAYWRIGHT_CHANNEL=chrome`. La prueba crea y elimina un usuario local y no guarda video, capturas ni trazas.

En `supabase/config.toml` están habilitados `enroll_enabled` y `verify_enabled` para TOTP local. Antes de un despliegue deberá verificarse la configuración equivalente del proyecto de destino y acordarse el procedimiento de recuperación de cuenta. Las migraciones se aplicaron solo en el entorno local; la validación local no implica habilitación en producción.

Validación local final: suite SQL 51 aprobadas y 0 fallidas; adaptador de claims 4 aprobadas; Vitest 759 aprobadas y 10 omitidas; Playwright general 23 aprobadas; Playwright con Auth real 2 aprobadas, incluidos los tres roles y sesiones simultáneas; TypeScript y ESLint aprobados. El build predeterminado con Turbopack falló al intentar abrir un puerto (operación no permitida); el build de producción con Webpack y la fixture local de fuentes pasó. El usuario confirmó manualmente el cierre y reapertura del navegador y el ciclo completo de TOTP.

## Cobertura de base de datos: bloque completo

La migración `20261201160000_trz30_mfa_remaining_rpcs.sql` protege 55 funciones adicionales: 45 RPC PL/pgSQL y 10 auxiliares SQL expuestos. Sumadas a las 14 anteriores, son **69 funciones con control MFA directo**. Las dos RPC de compatibilidad `validate_order_pallet` y `confirm_delivery_pallet` delegan en `validate_order_pallet_items` y `confirm_delivery_pallet_items`, respectivamente, que sí están protegidas. Las firmas exactas de las 55 funciones figuran en la migración. La migración correctiva `20261201180000_trz30_mfa_outbox_guard_order.sql` mueve ocho inicializaciones del outbox después del control MFA; sus permisos y validaciones originales se mantienen.

Funciones incorporadas por grupo:

- Acceso y usuarios: `approve_access_request`, `get_pending_access_requests`, `reject_access_request`, `restore_operator_access`, `revoke_operator_access`, `get_company_operators`, `create_company_with_manager`.
- Despachos, recepción y comprobantes: `assign_order_driver`, `confirm_dispatch_order`, `dissociate_pallet_from_order`, `get_order_delivery_pallets`, `update_assigned_pallet_quantity`, `validate_order_pallet_items`, `confirm_delivery_pallet_items`, `register_delivery_receipt`.
- Depósitos, ubicaciones y umbrales: `manage_manual_warehouse`, `reactivate_manual_warehouse`, `generate_warehouse_locations`, `create_location_with_capacity`, `update_location_capacity`, `set_expiration_thresholds`.
- Planes: `get_company_plan_usage`, `change_company_plan`, `cancel_company_subscription`.
- ERP: `erp_company_provider`, `erp_dispatched_unreported`, `erp_integration_activity`, `erp_integration_event_detail`, `erp_integration_summary`, `erp_outbox_claim`, `erp_outbox_dispatch_documents_due`, `erp_outbox_driver_claim`, `erp_outbox_driver_mark_failed`, `erp_outbox_driver_mark_sent`, `erp_outbox_mark_failed`, `erp_outbox_mark_sent`, `erp_outbox_record_dispatch_document`, `erp_outbox_requeue`, `erp_outbox_retry_failed`, `erp_save_company_config`, `erp_sync_apply_orders`, `erp_sync_apply_warehouses`, `erp_sync_finish`, `erp_sync_save_dispatch_documents`, `erp_sync_start`.
- Auxiliares expuestos: `auth_company_id`, `auth_role`, `operates_for_distributor`, `order_belongs_to_auth_company`, `pallet_belongs_to_auth_company`, `pallet_in_active_order`, `order_pallet_insert_allowed`, `delivery_receipt_can_read`, `delivery_receipt_driver_can_write`, `driver_distributor_ids`. Sin MFA satisfecho devuelven NULL o ninguna fila para no divulgar el valor ni conceder acceso a una política dependiente.

El rol `authenticated` recibe `42501` al invocar las RPC operativas sin satisfacer MFA; se conservan las comprobaciones de negocio y los procesos de `service_role`. Las inicializaciones de sincronización que toman bloqueos se movieron después del control MFA. Los triggers y auxiliares internos sin acceso de cliente no se modificaron. `get_registration_companies` y `get_signup_plans` se conservan para registro; `valid_warehouse_layout` es un cálculo puro sobre su entrada y `delivery_receipts_max_per_order` devuelve una constante pública. El propio helper `mfa_assurance_satisfied` no se protege recursivamente.

La migración `20261201170000_trz30_mfa_storage.sql` agrega la política restrictiva `trz30_mfa_delivery_receipts` a `storage.objects`, limitada al bucket `delivery-receipts`; las políticas permisivas anteriores siguen verificando rol, empresa y asignación. Una URL firmada ya emitida permite acceder sin volver a evaluar RLS al usarla; su expiración y el cache de CDN son independientes, por lo que una respuesta cacheada puede persistir más allá del vencimiento. Véanse [control de acceso de Storage](https://supabase.com/docs/guides/storage/security/access-control) y [Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn).

`trz30_mfa_remaining_and_storage.sql` ejercita las 59 funciones PL/pgSQL protegidas con AAL1 y comprueba que se rechacen específicamente por MFA, además de los wrappers, auxiliares, roles, empresas, onboarding y lectura/escritura de Storage con claims simuladas. La suite SQL local terminó con 51 aprobadas y 0 fallidas; el adaptador de claims, con 4 aprobadas. Se compararon los grants efectivos de las 144 firmas originales: ninguna diferencia. Las pruebas no sustituyen JWT reales ni validan URLs firmadas o CDN.

**Pendiente antes de producción:** definir recuperación de cuenta, verificar la configuración TOTP del proyecto de destino y revisar la gestión de URLs firmadas y caché. El vencimiento personalizado de 30 días permanece postergado. Las comprobaciones de aplicación y el tratamiento de errores de suscripción se incorporaron posteriormente, como se describe arriba.

## Estado de implementación: etapa 2.3.2 A

`20261201150000_trz30_mfa_stock_rpcs.sql` protege once RPC de pallets, lotes y stock: `get_lot_traceability`, `assign_pallet_location`, `erp_sync_apply_products`, `erp_sync_apply_lots`, `erp_sync_apply_stock`, `erp_stock_overview`, `erp_set_batch_picking_policy`, `request_erp_stock_entry`, `import_stock_rows`, `create_pallet_with_items` y `return_pallet_to_warehouse`. Para el rol efectivo `authenticated` se exige el helper antes de procesar la operación; las validaciones existentes de identidad, empresa, rol y estado se mantienen. `service_role` conserva sus grants y controles previos. En las tres RPC de sincronización, la inicialización que bloquea la ejecución se movió después del control MFA; la función interna `erp_sync_lock_run` mantiene la validación de la ejecución y el servicio.

Se excluyeron triggers y auxiliares internos sin grants para clientes como `assert_pallet_item_stock`, `erp_pallet_stock_usage` y `pallet_content_snapshot`: se invocan desde operaciones o triggers y sus propias reglas no son una entrada RPC directa para `authenticated`. `get_pallet_scan_details` ya se protegió en 2.3.1. Las funciones de despachos y recepción y los auxiliares expuestos `pallet_belongs_to_auth_company` y `pallet_in_active_order` se protegieron posteriormente en el bloque completo descrito arriba.

`trz30_mfa_stock_rpcs.sql` comprueba los once rechazos AAL1, llamadas AAL2, aislamiento, rol y servicio con claims simuladas. Las suites SQL existentes cubren funcionamiento y regresiones de importación, pallets y sincronización. En la etapa de aplicación se corrigió el tratamiento de errores de suscripción en `src/lib/plans/payments-query.ts`.

## Estado de implementación: etapa 2.3.1

La migración `20261201140000_trz30_mfa_read_rpcs.sql` protege las lecturas privilegiadas `get_expiration_thresholds()`, `get_pallet_scan_details(text)` y `get_company_subscription_access()`. Para un usuario humano con identidad que no satisface el helper, las tres devuelven `42501` antes de leer datos. Conservan firmas, resultados, volatilidad, `SECURITY DEFINER`, validaciones de empresa, rol y asignación, y grants previos. El rol efectivo `service_role` conserva sus permisos y los filtros originales por identidad; no se concede acceso a `service_role` para los umbrales.

La consulta de suscripción participa en `getSubscriptionAccess()` y `requireUserProfile()`. En esta etapa se detectó que la aplicación trataba errores de la RPC como `ended: false`; la implementación posterior distingue los errores y bloquea el acceso ante una consulta fallida.

`trz30_mfa_read_rpcs.sql` prueba claims simuladas AAL1/AAL2, separación entre empresas, chofer sin asignación, onboarding y servicio; las suites existentes cubren también chofer asignado y suscripciones. El adaptador de `scripts/test-sql.mjs` se revisó: no reescribe archivos con claims explícitas, ni llamadas dentro de comentarios o strings SQL ordinarios. `scripts/sql-legacy-claims.test.mjs` cubre esos casos y el `sub` vacío; los SQL con claims propias conservan sus casos inválidos. No reemplaza un parser SQL completo ni la prueba con JWT reales.

## Estado de implementación: etapa 2.2

La migración `20261201130000_trz30_mfa_public_rls.sql` incorpora `trz30_mfa_authenticated` como política restrictiva `FOR ALL` para `authenticated` en 30 tablas operativas de `public`, enumeradas en esa migración. Tanto `USING` como `WITH CHECK` invocan `mfa_assurance_satisfied()`. Las políticas permisivas existentes siguen exigiendo sus propias condiciones de rol, empresa y asignación; esta migración no otorga privilegios.

`users` y `access_requests` también están protegidas: un usuario nuevo sin factor verificado puede realizar onboarding con AAL1; si tiene un factor verificado debe completar MFA antes de leer o escribir esos datos. El catálogo `subscription_plans` queda accesible según sus reglas existentes para el registro. `companies` no tiene políticas permisivas directas para `authenticated`; `company_plan_change_requests`, `erp_company_credentials`, `plan_pallet_registrations`, `plan_usage_tracking` y `stock_import_rows` no tienen grants directos para ese rol. La vista `pallet_contents` utiliza `security_invoker` y depende de las tablas subyacentes. Los roles de servicio no están incluidos en la política restrictiva.

El helper se invoca como subconsulta escalar no correlacionada: un `EXPLAIN` local de lectura de `products` mostró un `InitPlan` para el helper. Esto no reemplaza una medición de carga con datos reales. Los helpers de rol y empresa conservan sus definiciones; las pruebas SQL comprueban aislamiento entre empresas y permisos de los tres roles.

Las pruebas antiguas que configuraban solo `request.jwt.claim.sub` se adaptan en memoria por `scripts/test-sql.mjs` a claims simuladas de sesión AAL1. Las pruebas de MFA usan claims explícitas. La ejecución manual de un archivo antiguo sin el runner puede requerir esa misma adaptación; ninguna de estas pruebas equivale a verificar un JWT real.

En el momento de la etapa 2.2 la protección era parcial. Las RPC, Storage, el servidor y las interfaces se integraron después como se describe arriba. La expiración personalizada de 30 días sigue postergada y la recuperación de cuenta requiere definición antes del despliegue.

El inventario siguiente conserva la instantánea inicial de Supabase local y sus clasificaciones provisionales; las decisiones posteriores están documentadas en las secciones anteriores.

Para la siguiente etapa, los accesos a inventario, órdenes, pallets, entregas, trazabilidad, operadores y ERP deben considerarse protegidos. Las operaciones de planes, pagos y suscripción también requieren control, sin alterar las restricciones existentes de rol y empresa. El listado público `get_registration_companies()` y el catálogo `get_signup_plans()` participan en el registro; las operaciones de onboarding y estado de acceso requieren clasificar cada dato y acción antes de imponer una regla. Las funciones auxiliares usadas por políticas necesitan revisión de dependencia y recursión antes de añadir controles. Las funciones internas y aquellas de servicio deben evaluarse por sus grants, llamadores y cuerpo; un grant por sí solo no demuestra la vía real de ejecución.

Las políticas de `storage.objects` para comprobantes requieren protección; las acciones ERP que acceden a `service_role` requieren autorización de usuario antes de las llamadas privilegiadas. Los cron conservan su autenticación propia. Se aceptó la gestión nativa de factores y se postergó el vencimiento personalizado de 30 días. Antes de aplicar políticas, se deben probar los flujos de registro y servicio y proteger las RPC que eluden RLS.

En la revisión de la etapa 2 se observaron 52 funciones PL/pgSQL `SECURITY DEFINER` ejecutables por `authenticated`. Entre ellas hay operaciones de acceso, inventario, entregas, ERP, pagos y onboarding; varias admiten también `service_role`. Tres funciones SQL `SECURITY DEFINER` devuelven datos operativos directamente: `get_expiration_thresholds()`, `get_pallet_scan_details(text)` y `get_company_subscription_access()`. No es suficiente agregar políticas restrictivas a las tablas: hay que revisar y proteger las funciones que acceden con privilegios de su propietario. `get_registration_companies()` y `get_signup_plans()` tienen fines de registro y necesitan mantener sus usos legítimos. Las funciones auxiliares usadas por políticas, triggers y procesos de servicio requieren tratamiento separado.

Instantánea PostgreSQL local tras migración 20261128110000; no incluye datos de usuarios. Clasificación inicial conservadora: «Decisión» requiere revisión individual antes de modificar permisos. ACL efectivas incluyen herencia y PUBLIC. Los grants no sustituyen RLS. Dependencias son solamente las registradas por pg_depend; SQL dinámico y cuerpos PL/pgSQL requieren revisión adicional.

## Relaciones y clasificación

Formato: esquema.nombre | tipo | RLS | opciones | clasificación.

- `public.access_requests` | r | RLS=t | — | Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public.batches` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.companies` | r | RLS=t | — | Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public.company_payments` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.company_plan_change_requests` | r | RLS=t | — | Decisión: sin grants directos a anon/authenticated; revisar RPC, triggers y servicio
- `public.company_plans` | r | RLS=t | — | Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public.delivery_discrepancies` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.dispatch_notes` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.dispatch_order_lines` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.dispatch_orders` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.distributor_batch_stocks` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.distributor_product_stocks` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.distributor_users` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.distributors` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.driver_vehicles` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.erp_company_credentials` | r | RLS=t | — | Decisión: sin grants directos a anon/authenticated; revisar RPC, triggers y servicio
- `public.erp_company_settings` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.erp_outbox_events` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.erp_outbox_retry_requests` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.erp_stock_balances` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.erp_sync_runs` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.erp_warehouse_mappings` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.movements` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.order_delivery_receipts` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.order_notifications` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.order_pallets` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.pallet_contents` | v | RLS=f | security_invoker=true | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.pallet_items` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.pallets` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.plan_pallet_registrations` | r | RLS=t | — | Decisión: sin grants directos a anon/authenticated; revisar RPC, triggers y servicio
- `public.plan_usage_tracking` | r | RLS=t | — | Decisión: sin grants directos a anon/authenticated; revisar RPC, triggers y servicio
- `public.products` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.stock_import_rows` | r | RLS=t | — | Decisión: sin grants directos a anon/authenticated; revisar RPC, triggers y servicio
- `public.subscription_plans` | r | RLS=t | — | Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public.traceability_events` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.users` | r | RLS=t | — | Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public.warehouse_locations` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public.warehouses` | r | RLS=t | — | Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `storage.buckets` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.buckets_analytics` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.buckets_vectors` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.iceberg_namespaces` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.iceberg_tables` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.migrations` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.objects` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.s3_multipart_uploads` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.s3_multipart_uploads_parts` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage.vector_indexes` | r | RLS=t | — | Decisión: objeto interno de Storage; evaluar política/API y acceso directo

## Grants efectivos por rol y relación

Formato: esquema | relación | rol | privilegios. Ausencia significa que no se observó privilegio de tabla para ese rol.

- `public | access_requests | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | access_requests | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | batches | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | batches | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | companies | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | companies | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | company_payments | authenticated | SELECT`
- `public | company_payments | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | company_plan_change_requests | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | company_plans | authenticated | SELECT`
- `public | company_plans | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | delivery_discrepancies | authenticated | REFERENCES,SELECT,TRIGGER,TRUNCATE`
- `public | delivery_discrepancies | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | dispatch_notes | authenticated | SELECT`
- `public | dispatch_notes | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | dispatch_order_lines | authenticated | SELECT`
- `public | dispatch_order_lines | service_role | SELECT`
- `public | dispatch_orders | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE`
- `public | dispatch_orders | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributor_batch_stocks | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributor_batch_stocks | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributor_product_stocks | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributor_product_stocks | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributor_users | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributor_users | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributors | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | distributors | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | driver_vehicles | authenticated | DELETE,INSERT,SELECT,UPDATE`
- `public | erp_company_settings | authenticated | SELECT`
- `public | erp_company_settings | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | erp_outbox_events | authenticated | SELECT`
- `public | erp_outbox_events | service_role | SELECT`
- `public | erp_outbox_retry_requests | authenticated | SELECT`
- `public | erp_stock_balances | authenticated | SELECT`
- `public | erp_stock_balances | service_role | SELECT`
- `public | erp_sync_runs | authenticated | SELECT`
- `public | erp_sync_runs | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | erp_warehouse_mappings | authenticated | SELECT`
- `public | erp_warehouse_mappings | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | movements | authenticated | INSERT,SELECT`
- `public | movements | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | order_delivery_receipts | authenticated | SELECT`
- `public | order_delivery_receipts | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | order_notifications | authenticated | DELETE,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | order_notifications | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | order_pallets | authenticated | INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE`
- `public | order_pallets | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | pallet_contents | authenticated | SELECT`
- `public | pallet_contents | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | pallet_items | authenticated | SELECT`
- `public | pallet_items | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | pallets | authenticated | DELETE,REFERENCES,SELECT,TRIGGER,TRUNCATE`
- `public | pallets | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | plan_pallet_registrations | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | plan_usage_tracking | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | products | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | products | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | stock_import_rows | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | subscription_plans | authenticated | SELECT`
- `public | subscription_plans | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | traceability_events | authenticated | INSERT,SELECT`
- `public | traceability_events | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | users | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | users | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | warehouse_locations | authenticated | SELECT`
- `public | warehouse_locations | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `public | warehouses | authenticated | SELECT`
- `public | warehouses | service_role | SELECT`
- `storage | buckets | anon | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | buckets | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | buckets | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | buckets_analytics | anon | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | buckets_analytics | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | buckets_analytics | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | buckets_vectors | anon | SELECT`
- `storage | buckets_vectors | authenticated | SELECT`
- `storage | buckets_vectors | service_role | SELECT`
- `storage | iceberg_namespaces | anon | SELECT`
- `storage | iceberg_namespaces | authenticated | SELECT`
- `storage | iceberg_namespaces | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | iceberg_tables | anon | SELECT`
- `storage | iceberg_tables | authenticated | SELECT`
- `storage | iceberg_tables | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | objects | anon | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | objects | authenticated | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | objects | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | s3_multipart_uploads | anon | SELECT`
- `storage | s3_multipart_uploads | authenticated | SELECT`
- `storage | s3_multipart_uploads | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | s3_multipart_uploads_parts | anon | SELECT`
- `storage | s3_multipart_uploads_parts | authenticated | SELECT`
- `storage | s3_multipart_uploads_parts | service_role | DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`
- `storage | vector_indexes | anon | SELECT`
- `storage | vector_indexes | authenticated | SELECT`
- `storage | vector_indexes | service_role | SELECT`

## Grants directos a PUBLIC en relaciones

- Ninguno observado.

## Políticas vigentes

Formato: esquema | tabla | política | tipo | roles | comando | USING | WITH CHECK. Clasificación heredada de la relación; las excepciones por operación deben revisarse.

- `public | access_requests | insert own pending request | PERMISSIVE | {authenticated} | INSERT |  | ((user_id = ( SELECT auth.uid() AS uid)) AND (status = 'pending'::text))` — Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public | access_requests | read own request | PERMISSIVE | {authenticated} | SELECT | (user_id = ( SELECT auth.uid() AS uid)) | ` — Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public | batches | batches_delete_manager | PERMISSIVE | {authenticated} | DELETE | ((auth_role() = 'logistics_manager'::user_role) AND (product_id IN ( SELECT p.id` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | batches | batches_insert_manager | PERMISSIVE | {authenticated} | INSERT |  | ((auth_role() = 'logistics_manager'::user_role) AND (product_id IN ( SELECT p.id` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | batches | batches_select_company | PERMISSIVE | {authenticated} | SELECT | (product_id IN ( SELECT p.id` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | batches | batches_update_manager | PERMISSIVE | {authenticated} | UPDATE | ((auth_role() = 'logistics_manager'::user_role) AND (product_id IN ( SELECT p.id` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | company_payments | company_payments_read | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | company_plans | company_plans_read | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (EXISTS ( SELECT 1` — Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public | delivery_discrepancies | delivery_discrepancies_select | PERMISSIVE | {authenticated} | SELECT | (((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id())) OR ((auth_role() = 'driver_operator'::user_role) AND (driver_id = ( SELECT auth.uid() AS uid)))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | dispatch_notes | dispatch_notes_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role]))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | dispatch_notes | dispatch_notes_select_driver | PERMISSIVE | {authenticated} | SELECT | ((( SELECT auth_role() AS auth_role) = 'driver_operator'::user_role) AND (company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | dispatch_order_lines | dispatch_order_lines_select | PERMISSIVE | {authenticated} | SELECT | (((( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = ( SELECT auth_company_id() AS auth_company_id))) OR ((( SELECT auth_role() AS auth_role) = 'driver_operator'::user_role) AND (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | dispatch_orders | orders_insert | PERMISSIVE | {authenticated} | INSERT |  | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id()) AND (created_by = ( SELECT auth.uid() AS uid)) AND (status = 'draft'::order_status) AND (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | dispatch_orders | orders_select | PERMISSIVE | {authenticated} | SELECT | (((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id())) OR ((auth_role() = 'driver_operator'::user_role) AND (driver_id = ( SELECT auth.uid() AS uid)))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | distributor_batch_stocks | distributor_batch_stocks_logistics | PERMISSIVE | {authenticated} | SELECT | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id())) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | distributor_product_stocks | distributor_product_stocks_logistics | PERMISSIVE | {authenticated} | SELECT | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id())) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | distributor_users | distributor_users_self_select | PERMISSIVE | {authenticated} | SELECT | (user_id = ( SELECT auth.uid() AS uid)) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | distributors | distributors_select | PERMISSIVE | {authenticated} | SELECT | (((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id())) OR ((auth_role() = 'driver_operator'::user_role) AND (id IN ( SELECT driver_distributor_ids() AS driver_distributor_ids)))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | driver_vehicles | driver_vehicles_delete | PERMISSIVE | {authenticated} | DELETE | ((( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (company_id = ( SELECT auth_company_id() AS auth_company_id))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | driver_vehicles | driver_vehicles_insert | PERMISSIVE | {authenticated} | INSERT |  | ((( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (company_id = ( SELECT auth_company_id() AS auth_company_id)))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | driver_vehicles | driver_vehicles_select | PERMISSIVE | {authenticated} | SELECT | (((( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (company_id = ( SELECT auth_company_id() AS auth_company_id))) OR ((( SELECT auth_role() AS auth_role) = 'driver_operator'::user_role) AND (driver_id = ( SELECT auth.uid() AS uid)))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | driver_vehicles | driver_vehicles_update | PERMISSIVE | {authenticated} | UPDATE | ((( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (company_id = ( SELECT auth_company_id() AS auth_company_id))) | ((( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (company_id = ( SELECT auth_company_id() AS auth_company_id)))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | erp_company_settings | erp settings: company reads | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role]))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | erp_outbox_events | erp_outbox_events_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role]))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | erp_outbox_retry_requests | erp_outbox_retry_requests_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role)) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | erp_stock_balances | erp_stock_balances_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role]))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | erp_sync_runs | erp_sync_runs_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role)) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | erp_warehouse_mappings | erp_warehouse_mappings_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role)) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | movements | movements_select | PERMISSIVE | {authenticated} | SELECT | (((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (pallet_id IN ( SELECT pallets.id` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | order_delivery_receipts | delivery receipts: read | PERMISSIVE | {authenticated} | SELECT | delivery_receipt_can_read(company_id, order_id) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | order_notifications | order_notifications_select | PERMISSIVE | {public} | SELECT | ((company_id = auth_company_id()) AND (auth_role() = ANY (visible_roles))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | order_pallets | order_pallets_insert_manager | PERMISSIVE | {authenticated} | INSERT |  | ((auth_role() = 'logistics_manager'::user_role) AND order_pallet_insert_allowed(order_id, pallet_id))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | order_pallets | order_pallets_select | PERMISSIVE | {authenticated} | SELECT | (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | pallet_items | pallet_items_select | PERMISSIVE | {authenticated} | SELECT | (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | pallets | pallets_delete_logistics_in_warehouse | PERMISSIVE | {public} | DELETE | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id()) AND (status = 'in_warehouse'::pallet_status)) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | pallets | pallets_insert_manager | PERMISSIVE | {authenticated} | INSERT |  | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id()) AND (status = 'in_warehouse'::pallet_status) AND (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | pallets | pallets_select | PERMISSIVE | {authenticated} | SELECT | (((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id())) OR ((auth_role() = 'driver_operator'::user_role) AND (EXISTS ( SELECT 1` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | pallets | pallets_update_internal_roles | PERMISSIVE | {public} | UPDATE | ((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id())) | ((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id()))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | products | products_delete_manager | PERMISSIVE | {authenticated} | DELETE | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id())) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | products | products_insert_manager | PERMISSIVE | {authenticated} | INSERT |  | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id()))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | products | products_select_company | PERMISSIVE | {authenticated} | SELECT | (company_id = auth_company_id()) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | products | products_update_manager | PERMISSIVE | {authenticated} | UPDATE | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id())) | ((auth_role() = 'logistics_manager'::user_role) AND (company_id = auth_company_id()))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | subscription_plans | subscription_plans_read | PERMISSIVE | {authenticated} | SELECT | ((( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role) AND (EXISTS ( SELECT 1` — Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public | traceability_events | events_insert_authorized_roles | PERMISSIVE | {authenticated} | INSERT |  | ((company_id = auth_company_id()) AND (auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (user_id = ( SELECT auth.uid() AS uid)))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | traceability_events | events_select | PERMISSIVE | {public} | SELECT | ((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id())) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | traceability_events | events_select_driver | PERMISSIVE | {authenticated} | SELECT | ((auth_role() = 'driver_operator'::user_role) AND (order_id IN ( SELECT dispatch_orders.id` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | users | users_select | PERMISSIVE | {authenticated} | SELECT | ((id = ( SELECT auth.uid() AS uid)) OR ((auth_role() = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) AND (company_id = auth_company_id()))) | ` — Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public | users | users_select_self | PERMISSIVE | {authenticated} | SELECT | (id = ( SELECT auth.uid() AS uid)) | ` — Decisión: participa en identidad, onboarding o planes; separar acceso previo y protegido
- `public | warehouse_locations | locations_insert | PERMISSIVE | {authenticated} | INSERT |  | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['warehouse_operator'::user_role, 'logistics_manager'::user_role])))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | warehouse_locations | locations_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['warehouse_operator'::user_role, 'logistics_manager'::user_role]))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | warehouses | warehouses_layout_update | PERMISSIVE | {authenticated} | UPDATE | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role)) | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = 'logistics_manager'::user_role))` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `public | warehouses | warehouses_select | PERMISSIVE | {authenticated} | SELECT | ((company_id = ( SELECT auth_company_id() AS auth_company_id)) AND (( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role]))) | ` — Requiere MFA: datos accesibles a clientes; conservar restricciones existentes
- `storage | objects | delivery receipts: company reads | PERMISSIVE | {authenticated} | SELECT | ((bucket_id = 'delivery-receipts'::text) AND ((storage.foldername(name))[1] = (( SELECT auth_company_id() AS auth_company_id))::text) AND ((( SELECT auth_role() AS auth_role) = ANY (ARRAY['logistics_manager'::user_role, 'warehouse_operator'::user_role])) OR delivery_receipt_driver_can_write(name))) | ` — Decisión: objeto interno de Storage; evaluar política/API y acceso directo
- `storage | objects | delivery receipts: driver uploads | PERMISSIVE | {authenticated} | INSERT |  | ((bucket_id = 'delivery-receipts'::text) AND (( SELECT auth_role() AS auth_role) = 'driver_operator'::user_role) AND delivery_receipt_driver_can_write(name))` — Decisión: objeto interno de Storage; evaluar política/API y acceso directo

## Funciones y firmas exactas

Formato: firma | SECURITY DEFINER | volatilidad | configuración | ejecutable por anon / authenticated / service_role / PUBLIC | clasificación inicial. EXECUTE no implica que la función sea segura ni que PostgREST la exponga: confirmar firma, esquema y usos.

- `auth_company_id()` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `operates_for_distributor(uuid)` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `set_updated_at()` | definer=f | v | — | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `order_belongs_to_auth_company(uuid)` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `pallet_belongs_to_auth_company(uuid)` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `validate_order_pallet(uuid,text)` | definer=f | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `confirm_dispatch_order(uuid)` | definer=t | v | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `dissociate_pallet_from_order(uuid,uuid)` | definer=t | v | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `get_registration_companies()` | definer=t | v | search_path=public | t/t/t/f | Accesible antes de MFA: registro público; revisar datos retornados
- `protect_pallet_qr_code()` | definer=f | v | search_path="" | t/t/t/t | Decisión: ejecutable por anon; revisar necesidad y exposición
- `get_pending_access_requests()` | definer=t | s | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `approve_access_request(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `active_manager_company_id()` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `reject_access_request(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `revoke_operator_access(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `restore_operator_access(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `get_expiration_thresholds()` | definer=t | s | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `set_expiration_thresholds(integer,integer,integer)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `prevent_event_mutation()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `enforce_event_author()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `get_lot_traceability(text)` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `assign_order_driver(uuid,uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `get_order_delivery_pallets(uuid)` | definer=t | s | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `confirm_delivery_pallet(uuid,text,text)` | definer=f | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `auth_role()` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `get_company_operators()` | definer=t | s | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `guard_direct_pallet_status()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `clear_departed_pallet_location()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `assign_pallet_location(uuid,uuid,uuid)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `guard_location_event()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `set_batch_company()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `guard_erp_synced_row()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_sync_bump(jsonb,text)` | definer=f | i | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_sync_error(text,text,text,text)` | definer=f | i | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_sync_lock_run(uuid)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_sync_save(uuid,text,jsonb,jsonb)` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_sync_today()` | definer=f | s | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_sync_start(uuid,uuid,text)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_finish(uuid,text)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_apply_products(uuid,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_apply_lots(uuid,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_apply_stock(uuid,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_apply_orders(uuid,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `guard_erp_outbox_event()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_max_attempts()` | definer=f | i | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_backoff(integer)` | definer=f | i | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_lease()` | definer=f | i | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_default_uom(text)` | definer=f | i | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_dispatch_payload(uuid,uuid,timestamp with time zone)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_actor_company()` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_mark_sent(uuid,integer,text,boolean)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_mark_failed(uuid,integer,text,text,boolean)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_requeue(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_retry_failed(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_integration_summary()` | definer=f | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_dispatched_unreported(integer,integer)` | definer=f | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_integration_event_detail(text,uuid)` | definer=f | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `pallet_in_active_order(uuid,uuid)` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `order_pallet_insert_allowed(uuid,uuid)` | definer=t | s | search_path=public | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_quantity_problem(numeric,text,boolean)` | definer=f | i | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_dispatch_documents_due(uuid,integer)` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_record_dispatch_document(uuid,text,text)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_save_dispatch_documents(uuid,jsonb,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_pallet_stock_usage(uuid,uuid,text)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `enforce_erp_stock_cap()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_stock_overview()` | definer=t | s | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `update_assigned_pallet_quantity(uuid,numeric)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_untrack_non_dispatch()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `delivery_receipt_driver_can_write(text)` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `delivery_receipt_can_read(uuid,uuid)` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `delivery_receipts_max_per_order()` | definer=f | i | search_path="" | t/t/t/t | Decisión: ejecutable por anon; revisar necesidad y exposición
- `register_delivery_receipt(uuid,text,text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_delivery_payload(uuid)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `enqueue_erp_delivery_report()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_delivery_event_order(erp_outbox_events)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_driver_actor()` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_driver_owns(erp_outbox_events,uuid)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_driver_mark_sent(uuid,integer,text,boolean)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_driver_mark_failed(uuid,integer,text,text,boolean)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `get_pallet_scan_details(text)` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `default_warehouse_code()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_sync_save_notices(uuid,jsonb)` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_warehouse_code(uuid,text)` | definer=f | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_sync_apply_warehouses(uuid,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `driver_distributor_ids()` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_set_batch_picking_policy(uuid,text)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_sync_auto_companies()` | definer=t | s | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_integration_activity(text,text,timestamp with time zone,timestamp with time zone,text,integer,integer)` | definer=f | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `trazflow_cron_request(text)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `request_erp_stock_entry(uuid,text,text,numeric,text)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_pallet_scan_event(uuid,uuid,text,timestamp with time zone)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `enqueue_erp_pallet_scan()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `record_plan_pallet_registration()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `get_company_plan_usage()` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `change_company_plan(text,text,timestamp with time zone,uuid,boolean)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `reject_payment_after_cancellation()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `cancel_company_subscription(boolean)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `get_company_subscription_access()` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `import_stock_rows(uuid,text,boolean,jsonb)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `mirror_single_pallet_content()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `check_pallet_item()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `pallet_content_snapshot(uuid)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `snapshot_order_pallet_content()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `refresh_draft_pallet_content()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `assert_pallet_item_stock(uuid,uuid,uuid,text,numeric)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `check_pallet_item_stock()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `create_pallet_with_items(jsonb,text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `normalize_pallet_observations(jsonb)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `validate_order_pallet_items(uuid,text,jsonb)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `confirm_delivery_pallet_items(uuid,text,text,jsonb)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `validate_order_pallet_legacy(uuid,text)` | definer=t | v | search_path=public | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `confirm_delivery_pallet_legacy(uuid,text,text)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `guard_dispatch_content()` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `return_pallet_to_warehouse(text,text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `guard_dispatch_note_immutable()` | definer=f | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `dispatch_note_content(uuid,uuid)` | definer=t | s | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `issue_dispatch_note(uuid,timestamp with time zone,uuid,boolean)` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `enqueue_dispatch_note()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `driver_vehicles_check_driver()` | definer=t | v | search_path=public | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_save_company_config(text,text,text,text,text,integer,text,text,text,text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_company_provider(uuid)` | definer=t | s | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_company_connection(uuid)` | definer=t | s | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_outbox_claim(integer,uuid,uuid)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_driver_claim(uuid)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `erp_outbox_due_companies()` | definer=t | s | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `erp_pallet_items_v2(uuid,jsonb)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_outbox_dispatch_payload_v2(uuid,uuid,timestamp with time zone)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_pallet_scan_event_v2(uuid,uuid,text,timestamp with time zone,jsonb)` | definer=t | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_pallet_item_snapshot_v2(uuid,jsonb)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `clear_erp_dispatch_snapshot_on_insert()` | definer=f | v | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_observed_item_v2(uuid,jsonb,jsonb)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `erp_content_differences_v2(uuid,uuid)` | definer=t | s | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `is_valid_cuit(text)` | definer=f | i | search_path="" | f/f/f/f | No aplica como RPC de esos roles; revisar uso interno y triggers
- `get_signup_plans()` | definer=t | s | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `create_company_with_manager(text,text,text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `valid_warehouse_layout(jsonb)` | definer=f | i | search_path="" | t/t/t/t | Decisión: ejecutable por anon; revisar necesidad y exposición
- `validate_location_layout()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `guard_warehouse_layout_levels()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `lock_pallet_warehouse_for_stock()` | definer=t | v | search_path="" | f/f/t/f | Servicio: sin EXECUTE efectivo a anon/authenticated; verificar uso y propietario
- `manage_manual_warehouse(text,text,text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `reactivate_manual_warehouse(text)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `generate_warehouse_locations(text,jsonb,jsonb)` | definer=t | v | search_path="" | f/t/f/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `create_location_with_capacity(text,text,text,text,text,text,integer)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA
- `update_location_capacity(uuid,integer,integer)` | definer=t | v | search_path="" | f/t/t/f | Decisión: callable por authenticated; clasificar como operación protegida o auxiliar previa a MFA

## Dependencias de políticas a funciones registradas

Formato: esquema | relación | política | esquema de función | firma.

- `public | access_requests | insert own pending request | auth | auth.uid()`
- `public | access_requests | read own request | auth | auth.uid()`
- `public | batches | batches_delete_manager | public | auth_company_id()`
- `public | batches | batches_delete_manager | public | auth_role()`
- `public | batches | batches_insert_manager | public | auth_company_id()`
- `public | batches | batches_insert_manager | public | auth_role()`
- `public | batches | batches_select_company | public | auth_company_id()`
- `public | batches | batches_update_manager | public | auth_company_id()`
- `public | batches | batches_update_manager | public | auth_company_id()`
- `public | batches | batches_update_manager | public | auth_role()`
- `public | batches | batches_update_manager | public | auth_role()`
- `public | company_payments | company_payments_read | auth | auth.uid()`
- `public | company_payments | company_payments_read | public | auth_company_id()`
- `public | company_payments | company_payments_read | public | auth_role()`
- `public | company_plans | company_plans_read | auth | auth.uid()`
- `public | company_plans | company_plans_read | public | auth_company_id()`
- `public | company_plans | company_plans_read | public | auth_role()`
- `public | delivery_discrepancies | delivery_discrepancies_select | auth | auth.uid()`
- `public | delivery_discrepancies | delivery_discrepancies_select | public | auth_company_id()`
- `public | delivery_discrepancies | delivery_discrepancies_select | public | auth_role()`
- `public | dispatch_notes | dispatch_notes_select | public | auth_company_id()`
- `public | dispatch_notes | dispatch_notes_select | public | auth_role()`
- `public | dispatch_notes | dispatch_notes_select_driver | auth | auth.uid()`
- `public | dispatch_notes | dispatch_notes_select_driver | public | auth_company_id()`
- `public | dispatch_notes | dispatch_notes_select_driver | public | auth_role()`
- `public | dispatch_order_lines | dispatch_order_lines_select | auth | auth.uid()`
- `public | dispatch_order_lines | dispatch_order_lines_select | public | auth_company_id()`
- `public | dispatch_order_lines | dispatch_order_lines_select | public | auth_role()`
- `public | dispatch_orders | orders_insert | auth | auth.uid()`
- `public | dispatch_orders | orders_insert | public | auth_company_id()`
- `public | dispatch_orders | orders_insert | public | auth_role()`
- `public | dispatch_orders | orders_select | auth | auth.uid()`
- `public | dispatch_orders | orders_select | public | auth_company_id()`
- `public | dispatch_orders | orders_select | public | auth_role()`
- `public | distributor_batch_stocks | distributor_batch_stocks_logistics | public | auth_company_id()`
- `public | distributor_batch_stocks | distributor_batch_stocks_logistics | public | auth_role()`
- `public | distributor_product_stocks | distributor_product_stocks_logistics | public | auth_company_id()`
- `public | distributor_product_stocks | distributor_product_stocks_logistics | public | auth_role()`
- `public | distributor_users | distributor_users_self_select | auth | auth.uid()`
- `public | distributors | distributors_select | public | auth_company_id()`
- `public | distributors | distributors_select | public | auth_role()`
- `public | distributors | distributors_select | public | driver_distributor_ids()`
- `public | driver_vehicles | driver_vehicles_delete | public | auth_company_id()`
- `public | driver_vehicles | driver_vehicles_delete | public | auth_role()`
- `public | driver_vehicles | driver_vehicles_insert | public | auth_company_id()`
- `public | driver_vehicles | driver_vehicles_insert | public | auth_role()`
- `public | driver_vehicles | driver_vehicles_select | auth | auth.uid()`
- `public | driver_vehicles | driver_vehicles_select | public | auth_company_id()`
- `public | driver_vehicles | driver_vehicles_select | public | auth_role()`
- `public | driver_vehicles | driver_vehicles_update | public | auth_company_id()`
- `public | driver_vehicles | driver_vehicles_update | public | auth_company_id()`
- `public | driver_vehicles | driver_vehicles_update | public | auth_role()`
- `public | driver_vehicles | driver_vehicles_update | public | auth_role()`
- `public | erp_company_settings | erp settings: company reads | public | auth_company_id()`
- `public | erp_company_settings | erp settings: company reads | public | auth_role()`
- `public | erp_outbox_events | erp_outbox_events_select | public | auth_company_id()`
- `public | erp_outbox_events | erp_outbox_events_select | public | auth_role()`
- `public | erp_outbox_retry_requests | erp_outbox_retry_requests_select | public | auth_company_id()`
- `public | erp_outbox_retry_requests | erp_outbox_retry_requests_select | public | auth_role()`
- `public | erp_stock_balances | erp_stock_balances_select | public | auth_company_id()`
- `public | erp_stock_balances | erp_stock_balances_select | public | auth_role()`
- `public | erp_sync_runs | erp_sync_runs_select | public | auth_company_id()`
- `public | erp_sync_runs | erp_sync_runs_select | public | auth_role()`
- `public | erp_warehouse_mappings | erp_warehouse_mappings_select | public | auth_company_id()`
- `public | erp_warehouse_mappings | erp_warehouse_mappings_select | public | auth_role()`
- `public | movements | movements_select | auth | auth.uid()`
- `public | movements | movements_select | public | auth_company_id()`
- `public | movements | movements_select | public | auth_role()`
- `public | order_delivery_receipts | delivery receipts: read | public | delivery_receipt_can_read(uuid,uuid)`
- `public | order_notifications | order_notifications_select | public | auth_company_id()`
- `public | order_notifications | order_notifications_select | public | auth_role()`
- `public | order_pallets | order_pallets_insert_manager | public | auth_role()`
- `public | order_pallets | order_pallets_insert_manager | public | order_pallet_insert_allowed(uuid,uuid)`
- `public | order_pallets | order_pallets_select | auth | auth.uid()`
- `public | order_pallets | order_pallets_select | public | auth_company_id()`
- `public | order_pallets | order_pallets_select | public | auth_role()`
- `public | pallets | pallets_delete_logistics_in_warehouse | public | auth_company_id()`
- `public | pallets | pallets_delete_logistics_in_warehouse | public | auth_role()`
- `public | pallets | pallets_insert_manager | public | auth_company_id()`
- `public | pallets | pallets_insert_manager | public | auth_role()`
- `public | pallets | pallets_select | auth | auth.uid()`
- `public | pallets | pallets_select | public | auth_company_id()`
- `public | pallets | pallets_select | public | auth_role()`
- `public | pallets | pallets_update_internal_roles | public | auth_company_id()`
- `public | pallets | pallets_update_internal_roles | public | auth_company_id()`
- `public | pallets | pallets_update_internal_roles | public | auth_role()`
- `public | pallets | pallets_update_internal_roles | public | auth_role()`
- `public | products | products_delete_manager | public | auth_company_id()`
- `public | products | products_delete_manager | public | auth_role()`
- `public | products | products_insert_manager | public | auth_company_id()`
- `public | products | products_insert_manager | public | auth_role()`
- `public | products | products_select_company | public | auth_company_id()`
- `public | products | products_update_manager | public | auth_company_id()`
- `public | products | products_update_manager | public | auth_company_id()`
- `public | products | products_update_manager | public | auth_role()`
- `public | products | products_update_manager | public | auth_role()`
- `public | subscription_plans | subscription_plans_read | auth | auth.uid()`
- `public | subscription_plans | subscription_plans_read | public | auth_role()`
- `public | traceability_events | events_insert_authorized_roles | auth | auth.uid()`
- `public | traceability_events | events_insert_authorized_roles | public | auth_company_id()`
- `public | traceability_events | events_insert_authorized_roles | public | auth_role()`
- `public | traceability_events | events_select | public | auth_company_id()`
- `public | traceability_events | events_select | public | auth_role()`
- `public | traceability_events | events_select_driver | auth | auth.uid()`
- `public | traceability_events | events_select_driver | public | auth_role()`
- `public | users | users_select | auth | auth.uid()`
- `public | users | users_select | public | auth_company_id()`
- `public | users | users_select | public | auth_role()`
- `public | users | users_select_self | auth | auth.uid()`
- `public | warehouse_locations | locations_insert | public | auth_company_id()`
- `public | warehouse_locations | locations_insert | public | auth_role()`
- `public | warehouse_locations | locations_select | public | auth_company_id()`
- `public | warehouse_locations | locations_select | public | auth_role()`
- `public | warehouses | warehouses_layout_update | public | auth_company_id()`
- `public | warehouses | warehouses_layout_update | public | auth_company_id()`
- `public | warehouses | warehouses_layout_update | public | auth_role()`
- `public | warehouses | warehouses_layout_update | public | auth_role()`
- `public | warehouses | warehouses_select | public | auth_company_id()`
- `public | warehouses | warehouses_select | public | auth_role()`
- `storage | objects | delivery receipts: company reads | storage | storage.foldername(text)`
- `storage | objects | delivery receipts: company reads | public | auth_company_id()`
- `storage | objects | delivery receipts: company reads | public | auth_role()`
- `storage | objects | delivery receipts: company reads | public | delivery_receipt_driver_can_write(text)`
- `storage | objects | delivery receipts: driver uploads | public | auth_role()`
- `storage | objects | delivery receipts: driver uploads | public | delivery_receipt_driver_can_write(text)`
