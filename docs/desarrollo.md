# Desarrollo local

Necesitás Docker y Node 24 ([`.nvmrc`](../.nvmrc)). La versión mínima de Node es 22.12.

**Usá siempre el Supabase local.** El ERP simulado escribe datos: no definas `ERP_PROVIDER` si la app apunta a la nube.

1. Instalá las dependencias e iniciá Supabase:

   ```bash
   npm ci
   npx supabase start
   ```

2. Creá la base con las migraciones y los datos de prueba. **Este comando borra los datos locales que ya tengas:**

   ```bash
   npx supabase db reset
   ```

3. Creá `.env.development.local` con los valores de `npx supabase status`. Git lo ignora y tiene prioridad sobre `.env.local`:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY o PUBLISHABLE_KEY>
   SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY o SECRET_KEY>
   ERP_ENV_COMPANY_ID=5eed0000-0000-0000-0000-000000000001
   ERP_PROVIDER=mock
   ```

4. Iniciá la app y abrí http://localhost:3000. Reiniciala cada vez que cambies un archivo `.env*`:

   ```bash
   npm run dev
   ```

5. Entrá con un usuario de prueba. Para traer productos, lotes y órdenes simuladas, abrí **Pallets** u **Órdenes de despacho** como logística y tocá **Sincronizar con ERP**. Después armá los pallets.

## Variables de entorno

La lista completa está en [`.env.example`](../.env.example).

| Variable | Para qué sirve |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Dirección de Supabase. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave pública de Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave privada para leer las credenciales de cada ERP y ejecutar tareas programadas. |
| `CRON_SECRET` | Protege las tareas programadas. Debe tener al menos 16 caracteres. |
| `ERP_ENV_COMPANY_ID` | Empresa que usa las variables `ERP_*` mientras no guarde su ERP en el panel. |
| `ERP_PROVIDER` | `mock`, `erpnext` u `odoo`. Vacía: sin ERP por variables. |
| `ERP_BASE_URL`, `ERP_API_KEY` | Conexión con ERPNext u Odoo. |
| `ERP_API_SECRET` | Solo ERPNext. |
| `ERP_ODOO_DB`, `ERP_ODOO_USER` | Solo Odoo. |
| `ERP_ITEM_GROUP` | Solo ERPNext: grupo de los productos creados al importar stock. |
| `ERP_MOCK_SCENARIO` | Solo mock: `ok`, `timeout`, `unauthorized`, `validation` o `server_error`. |
| `ERP_MOCK_DISPATCH_STATUS` | Solo mock: `confirmed` o `draft`. |
| `ERP_TIMEOUT_MS` | Espera máxima del ERP. Valor inicial: 10000 ms. |
| `ERP_SYNC_STALE_AFTER_HOURS` | Horas hasta marcar la sincronización como desactualizada. Valor inicial: 24. |

Solo las dos variables `NEXT_PUBLIC_` llegan al navegador. Nunca agregues ese prefijo a una clave privada.

## Usuarios de prueba

El comando `npx supabase db reset` los crea solos en tu base local. Su contraseña está en [`supabase/seeds/001_demo.sql`](../supabase/seeds/001_demo.sql). **No uses esas cuentas ni esa contraseña en la nube.**

| Email | Rol | Empresa |
| --- | --- | --- |
| `logistica@trazflow.test` | Responsable logístico | TrazFlow Demo |
| `deposito@trazflow.test` | Operador de depósito | TrazFlow Demo |
| `chofer@trazflow.test` | Chofer | TrazFlow Demo |
| `logistica.trz115@trazflow.test` | Responsable logístico | Demo distribuciones TRZ-115 |
| `deposito.trz115@trazflow.test` | Operador de depósito | Demo distribuciones TRZ-115 |

La segunda empresa trae depósitos, ubicaciones y pallets de ejemplo. Los datos salen de [`supabase/seeds`](../supabase/seeds); no los cargues en la nube.

## Problemas comunes

| Problema | Solución |
| --- | --- |
| "Tu empresa todavía no tiene un ERP" | Configuralo en **Integración ERP → Configuración**. En local también podés definir `ERP_ENV_COMPANY_ID` y `ERP_PROVIDER`, y reiniciar la app. |
| "El servidor no tiene acceso a la configuración del ERP de las empresas" | Completá `SUPABASE_SERVICE_ROLE_KEY`. Una línea vacía en `.env.development.local` tapa el valor de `.env.local`. |
| "No pudimos cargar esta pantalla" | Puede faltar una migración. Ejecutá `npx supabase migration up --local --include-all`. |
| Tu cuenta no funciona en local | Las cuentas de la nube no existen en la base local. Usá un usuario de prueba. |
| No llega un correo en local | Abrí Mailpit en http://127.0.0.1:54324. |

## Pruebas

| Comando | Qué comprueba |
| --- | --- |
| `npm test` | Pruebas unitarias y de contrato. |
| `npm run test:coverage` | Cobertura, en `coverage/index.html`. |
| `npm run typecheck` | Tipos de rutas y TypeScript. |
| `npm run lint` | Estilo y errores comunes. |
| `npm run check:migrations` | Nombres y versiones de las migraciones. |
| `npm run test:sql` | Base de datos. Requiere Supabase local iniciado y migrado. |
| `npm run test:e2e` | Flujos en el navegador, con datos simulados. |
| `npm run test:e2e:pallets` | [Pallets mixtos y reingresos](testing-pallets-mixtos.md), con datos simulados. |
| `npm run test:all` | Unitarias, navegador y pallets. |

Antes de las pruebas de navegador, ejecutá `npx playwright install chromium`. Para el resto de las suites, mirá la [guía de pruebas](testing-demo.md).

El CI revisa migraciones, estilo, tipos, pruebas unitarias y build en cada push o PR a `develop` y `main`.
