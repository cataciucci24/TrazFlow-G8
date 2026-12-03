# TrazFlow

[![CI](https://github.com/cataciucci24/TrazFlow-G8/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/cataciucci24/TrazFlow-G8/actions/workflows/ci.yml?query=branch%3Amain)

**Versión 0.1.0:** primera versión oficial funcional.

TrazFlow sigue cada pallet desde que se arma en el depósito hasta que se entrega.

Un ERP (el sistema de gestión de una empresa) sabe cuánto stock hay y qué se vendió, pero no siempre qué pasó con cada pallet. TrazFlow cubre esa parte: identifica cada pallet con un QR, controla que salga la mercadería correcta y guarda el historial. Funciona conectado a un ERP o solo.

**[Abrir TrazFlow](https://traz-flow-g8.vercel.app)** · [Cómo empezar](#cómo-empezar) · [Documentación](#documentación)

## Qué puede hacer cada rol

| Rol | Qué hace |
| --- | --- |
| **Responsable logístico** | Gestiona órdenes, pallets, lotes y depósitos. Asigna choferes, registra reingresos, aprueba accesos, configura el ERP y consulta alertas y pronósticos. |
| **Operador de depósito** | Arma pallets, los ubica, escanea los QR, valida su contenido, confirma despachos y cuenta el inventario. |
| **Chofer** | Ve solo las entregas que tiene asignadas, escanea los pallets, registra diferencias y sube el remito firmado. |

El destinatario de una orden no necesita cuenta. Más detalle en el [modelo de roles](docs/modelo-de-roles.md).

## Cómo empezar

1. Entrá a [TrazFlow](https://traz-flow-g8.vercel.app/register) y registrate con tu nombre, email y contraseña.
2. Elegí una opción:
   - **Dar de alta mi empresa:** completá el nombre y el CUIT. Vas a ser su responsable logístico.
   - **Sumarme a una empresa:** elegí la empresa y tu rol, operador de depósito o chofer.
3. Confirmá tu email con el correo que te llega e iniciá sesión.
4. Completá el registro:
   - **Empresa nueva:** elegí el plan Starter o Growth y entrá directo. El alta no genera cobros. La empresa empieza sin ERP y con un depósito `DEP-01`.
   - **Empresa existente:** enviá la solicitud y esperá a que el responsable logístico la apruebe.

Si rechazan tu solicitud, podés enviar otra, hasta 3 en total. Más detalle en la [guía de registro](docs/onboarding.md).

## Funciones de la v0.1.0

### Cuenta y seguridad

- Ingreso con contraseña o con un [código de 6 dígitos por correo](docs/trz29-ingreso-codigo-correo.md).
- [Recuperación de contraseña](docs/trz31-recuperar-contrasena.md) con un código por correo. Al terminar, se cierran todas las sesiones.
- Verificación en dos pasos (2FA) opcional, con una aplicación autenticadora. Se activa en **Seguridad personal**.
- Aprobación, rechazo, revocación y restauración de accesos.
- Cada empresa ve únicamente sus datos.

### Pallets y trazabilidad

- [Pallets mixtos](docs/persona3-pallets.md): varios productos y lotes bajo un solo QR, con cantidades por ítem y unidad.
- Etiquetas QR para imprimir de a una o por lote, en hojas A4.
- [Ficha del pallet al escanear](docs/pallet-scan-details.md): contenido, ubicación y última acción.
- Historial por pallet o por lote en una línea de tiempo, con descarga en Excel e impresión en PDF.
- Reingreso de un pallet entregado, con motivo obligatorio y sin borrar su historial.

### Depósitos, stock e inventario

- Alta y edición de depósitos, con una distribución configurable: pasillos, estanterías u otros niveles.
- [Ubicaciones con QR](docs/trz96-ubicaciones.md), generación masiva, capacidad y sugerencia de dónde guardar un pallet.
- [Inventario con escáner](docs/trz15-conteo-inventario.md): cada lectura se guarda, el conteo se puede retomar y al cerrarlo quedan las diferencias.
- [Importación de stock](docs/stock-import.md) desde Excel o CSV, con revisión antes de confirmar.
- Alertas de stock y vencimientos.
- Detección de mercadería inmovilizada y sugerencias para redistribuirla.

### Despachos y entregas

- Órdenes manuales o traídas del ERP, con filtros por estado y distribuidora.
- Validación de cada pallet con QR. Si el contenido no coincide, no se puede confirmar el despacho.
- Asignación de un chofer a cada orden.
- Planificación de viajes: avisa si los pallets no entran en el vehículo y sugiere qué dejar para otro viaje.
- [Remito digital](docs/remitos.md) imprimible, que conserva el contenido del despacho y separa los totales por unidad.
- Registro de entregas y diferencias por ítem, y foto o PDF del remito firmado.
- [Próximos pedidos](docs/next-order-forecast.md): fechas estimadas según el historial de cada cliente.

### Plan de la empresa

- Consulta y cambio de [plan](docs/company-plans.md), consumo, pagos registrados, comprobantes internos y cancelación.

## Integración con ERP

Cada empresa conecta su ERP desde **Integración ERP → Configuración**. Las credenciales se guardan cifradas. Es opcional: sin ERP, los productos, lotes y órdenes se cargan en TrazFlow.

| ERP | Qué permite |
| --- | --- |
| **ERPNext** | Traer datos y órdenes, e informar lo que pasa con los pallets. |
| **Odoo** | Solo traer depósitos, productos, lotes y stock. |
| **ERP simulado** | Probar la integración. No está disponible en producción. |

Con un ERP conectado:

- El ERP manda sobre productos, lotes, stock y órdenes. TrazFlow deja de crear esos datos a mano.
- **Sincronizar con ERP** trae los cambios. Las órdenes llegan como borradores.
- Con ERPNext, TrazFlow informa los despachos, las entregas y los remitos firmados. Si un envío falla, se puede reintentar sin duplicarlo.
- El panel muestra el estado de la conexión, los envíos pendientes y el historial de errores.

**El stock del ERP no es un pallet físico.** Sincronizar no crea pallets: se arman en TrazFlow a partir del stock disponible. Los pallets importados antes de esta separación conservan su historial.

Más detalle: [ERP por empresa](docs/erp-por-empresa.md), [sincronización](docs/erp-sync.md), [panel](docs/erp-integration-panel.md) y [contrato](docs/erp-contract.md).

## Qué todavía no hace

- **Odoo:** no trae órdenes ni recibe despachos o entregas. [Ver límites](docs/odoo-deploy.md).
- **Despachos parciales en órdenes del ERP:** no se puede despachar menos de lo pedido.
- **Transferencias:** no se puede pasar un pallet de un depósito a otro.
- **Reingresos parciales:** el pallet vuelve completo.
- **Validez fiscal:** los remitos y las facturas son documentos internos, sin CAE.
- **Pagos en línea:** no hay cobros dentro de la app.
- **Límites del plan:** TrazFlow avisa si se superan, pero no bloquea la operación.
- **Pérdida del 2FA:** si perdés la aplicación autenticadora, no podés recuperar el acceso por tu cuenta.
- **Administración de empresas:** no hay una pantalla para el equipo de TrazFlow. El plan Enterprise, la reactivación de una suscripción y la corrección de un CUIT se gestionan en la base.
- **Lista de empresas pública:** sus nombres se ven en el registro sin iniciar sesión.

## Tecnologías y arquitectura

- **Aplicación:** Next.js 16, React 19, TypeScript y Tailwind CSS, publicada en Vercel.
- **Datos y acceso:** Supabase, con PostgreSQL, autenticación y archivos. Las reglas de la base (RLS) limitan lo que ve cada usuario.
- **QR y Excel:** ZXing y ExcelJS.
- **Pruebas:** Vitest y Playwright.
- **ERPNext de la demo:** Docker en Oracle Cloud, con HTTPS mediante Caddy.

```mermaid
flowchart LR
  Users[Logística, depósito y choferes] --> App[Aplicación Next.js]
  App --> DB[Supabase: Auth, PostgreSQL, RLS y Storage]
  App --> Contract[Interfaz ErpClient]
  Contract --> Mock[ERP simulado en memoria]
  Contract --> ERP[Adaptador ERPNext]
  Contract --> Odoo[Adaptador Odoo: solo lectura]
  DB --> Outbox[Outbox y cron]
  Outbox --> Contract
```

La app habla con todos los ERP a través de `ErpClient`, en [`src/lib/erp`](src/lib/erp). Los envíos pendientes se guardan en una cola (outbox) y se procesan con reintentos. Más detalle: [arquitectura](docs/arquitectura.md), [componentes del ERP](docs/arquitectura-erp-componentes.md) y [decisiones](docs/decisiones/README.md).

## Desarrollo local

Necesitás Docker y Node 24 ([`.nvmrc`](.nvmrc)). La versión mínima de Node es 22.12.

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

### Variables de entorno

La lista completa está en [`.env.example`](.env.example).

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

### Usuarios de prueba

**Solo funcionan en local.** La contraseña de todos es `test1234`.

| Email | Rol | Empresa |
| --- | --- | --- |
| `logistica@trazflow.test` | Responsable logístico | TrazFlow Demo |
| `deposito@trazflow.test` | Operador de depósito | TrazFlow Demo |
| `chofer@trazflow.test` | Chofer | TrazFlow Demo |
| `logistica.trz115@trazflow.test` | Responsable logístico | Demo distribuciones TRZ-115 |
| `deposito.trz115@trazflow.test` | Operador de depósito | Demo distribuciones TRZ-115 |

La segunda empresa trae depósitos, ubicaciones y pallets de ejemplo. Los datos salen de [`supabase/seeds`](supabase/seeds); no los cargues en la nube.

### Problemas comunes

| Problema | Solución |
| --- | --- |
| "Tu empresa todavía no tiene un ERP" | Configuralo en **Integración ERP → Configuración**. En local también podés definir `ERP_ENV_COMPANY_ID` y `ERP_PROVIDER`, y reiniciar la app. |
| "El servidor no tiene acceso a la configuración del ERP de las empresas" | Completá `SUPABASE_SERVICE_ROLE_KEY`. Una línea vacía en `.env.development.local` tapa el valor de `.env.local`. |
| "No pudimos cargar esta pantalla" | Puede faltar una migración. Ejecutá `npx supabase migration up --local --include-all`. |
| Tu cuenta no funciona en local | Las cuentas de la nube no existen en la base local. Usá un usuario de prueba. |
| No llega un correo en local | Abrí Mailpit en http://127.0.0.1:54324. |

Si venís de una versión con usuarios `distributor_operator`, seguí la [transición a choferes](docs/transicion-choferes.md) antes de migrar.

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
| `npm run test:e2e:pallets` | [Pallets mixtos y reingresos](docs/testing-pallets-mixtos.md), con datos simulados. |
| `npm run test:all` | Unitarias, navegador y pallets. |

Antes de las pruebas de navegador, ejecutá `npx playwright install chromium`. Para el resto de las suites, mirá la [guía de pruebas](docs/testing-demo.md).

El CI revisa migraciones, estilo, tipos, pruebas unitarias y build en cada push o PR a `develop` y `main`.

## Equipo

| Integrante | Mail |
| --- | --- |
| Alvaro Capridi | acapridi@itba.edu.ar |
| Ambar Palermo | ampalermo@itba.edu.ar |
| Catalina Ciucci | cciuccicarrasco@itba.edu.ar |
| Guillermina Breccia | gbreccia@itba.edu.ar |
| Johanna Iriel Park | jpark@itba.edu.ar |
| Juan Ignacio Lopez | juanilopez@itba.edu.ar |
| Nahir Lopez | nahilopez@itba.edu.ar |

## Documentación

- **Uso:** [registro y accesos](docs/onboarding.md), [roles](docs/modelo-de-roles.md), [pallets y reingresos](docs/persona3-pallets.md), [remitos](docs/remitos.md), [inventario](docs/trz15-conteo-inventario.md) y [planes](docs/company-plans.md).
- **ERP:** [configuración por empresa](docs/erp-por-empresa.md), [contrato](docs/erp-contract.md), [pallets mixtos en el contrato](docs/erp-contract-mixtos.md), [ERPNext](docs/erpnext-deploy.md) y [Odoo](docs/odoo-deploy.md).
- **Desarrollo:** [arquitectura](docs/arquitectura.md), [decisiones](docs/decisiones/README.md), [seguridad y 2FA](docs/trz30-inventario-seguridad.md), [diseño responsive](docs/responsive-design.md) y [pruebas](docs/testing-demo.md).
