# Arquitectura actual: contexto y contenedores

Cada empresa elige su ERP desde la app. Ver [ERP por empresa](erp-por-empresa.md).

## Contexto (nivel 1)

```mermaid
flowchart LR
  L[Responsable logístico] --> T[TrazFlow]
  D[Operador de depósito] --> T
  C[Chofer] --> T
  T --> E[ERPNext / Odoo]
  T --> M[Servicio de correo de autenticación]
```

TrazFlow registra el recorrido físico de pallets y sus ítems. El ERP proporciona
catálogo, saldos y órdenes. Los destinatarios son datos comerciales; no tienen
cuenta propia. Odoo actualmente solo implementa salud y datos maestros.

## Contenedores (nivel 2)

```mermaid
flowchart TB
  B[Navegador: logística, depósito y chofer] -->|HTTPS| N[Next.js en Vercel: páginas, acciones y API]
  N --> A[Supabase Auth]
  N -->|RLS y RPC por empresa| P[(Supabase PostgreSQL)]
  N --> S[Supabase Storage: adjuntos]
  P -->|pg_cron / pg_net a las rutas cron con CRON_SECRET| N
  N -->|ErpClient: sincronización y outbox| X[Caddy HTTPS en Oracle]
  X --> F[ERPNext en Docker: 8080 detrás del proxy]
  N --> O[Odoo: adaptador de lectura, despliegue por configurar]
  N --> K[ERP simulado para desarrollo]
```

La IP reservada y el certificado del ERPNext se documentan en
[despliegue](erpnext-deploy.md). El puerto 8080 no acepta tráfico público en Oracle.
La app registra reportes pendientes en un outbox persistido; los cron y las
acciones los procesan con reintentos e idempotencia.

## Rutas para revisar el diseño

| Responsabilidad | Código / documentación |
| --- | --- |
| Puerto y tipos neutrales | [client.ts](../src/lib/erp/client.ts), [types.ts](../src/lib/erp/types.ts) |
| Selección del ERP de cada empresa | [company.ts](../src/lib/erp/company.ts), [factory.ts](../src/lib/erp/factory.ts) |
| Sincronización | [erp-sync](../src/lib/erp-sync), [flujo](erp-sync.md) |
| Outbox | [processor.ts](../src/lib/erp-outbox/processor.ts) |
| Cron | [erp-sync](../src/app/api/cron/erp-sync/route.ts), [erp-outbox](../src/app/api/cron/erp-outbox/route.ts) |
| Contenido físico del pallet | [contents.ts](../src/lib/pallets/contents.ts), [pallets mixtos](persona3-pallets.md) |
| Reglas de acceso | [modelo de roles](modelo-de-roles.md), migraciones RLS/RPC en [supabase](../supabase/migrations) |
| Contrato y tests compartidos | [contrato](erp-contract.md), [contract-suite.ts](../src/lib/erp/contract-suite.ts) |

El diagrama de componentes del módulo ERP (nivel 3, con fuente Mermaid) está en
[arquitectura-erp-componentes.md](arquitectura-erp-componentes.md) (TRZ-125).
