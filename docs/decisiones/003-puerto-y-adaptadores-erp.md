# 003 – Puerto `ErpClient` y adaptadores por ERP

Estado: **aceptada**
Fecha: 23/11/2026 · Autora: Guillermina Breccia (persona 2) · Historias: US-ERP-02, TRZ-113, TRZ-121, TRZ-125

## Contexto

TrazFlow complementa al ERP: registra el recorrido físico de los pallets y lo informa, pero productos, lotes, stock y
órdenes son del ERP. Cada cliente usa un ERP distinto (el cliente entrevistado trabaja con Softplan y la demo usa
ERPNext). En la devolución del Sprint 5 nos pidieron "definir una interfaz común, mantener los detalles de Frappe en
su adaptador y validar el diseño con una segunda integración acotada antes de sumar más ERP".

## Opciones consideradas

1. **Llamar a la API de ERPNext desde cada módulo** (sincronización, despacho, entrega, importación).
   Rápido al principio, pero cada pantalla y regla de negocio quedaría atada a doctypes y URLs de Frappe. Cambiar de
   ERP implicaría reescribir la app.
2. **Un puerto propio (`ErpClient`) con un contrato versionado y un adaptador por ERP.** La app solo conoce el
   contrato; cada ERP traduce su modelo a ese contrato.
3. **Delegar en una plataforma de integración externa (n8n, Make, un iPaaS) o en una API pública que adapte el
   cliente.** Saca el trabajo de TrazFlow, pero suma una dependencia que no controlamos y que no podíamos demostrar
   dentro de la materia. Queda como camino complementario en el roadmap.

## Decisión

Opción 2. `src/lib/erp/client.ts` define `ErpClient` y `src/lib/erp/types.ts` el contrato canónico (`externalId`
estables, nunca nombres; versión de contrato explícita). `getErpClient(companyId)` en `index.ts` es la **única
puerta**: desde TRZ-112 elige el adaptador según la configuración de cada empresa (`erp_company_settings` +
credenciales cifradas en Supabase Vault). Los adaptadores son `ErpNextClient`, `OdooClient` (solo lectura) y
`MockErpClient`. Una suite de contrato compartida (`contract-suite.ts`) corre los mismos casos contra los tres.

## Consecuencias y trade-offs

- **Se validó con Odoo (TRZ-113):** sumar el segundo ERP no tocó pantallas, acciones ni migraciones. Fuera del
  adaptador solo cambiaron `types.ts` (la lista `ERP_PROVIDERS`), `config.ts` (la variante de configuración) e
  `index.ts` (el `case` de la fábrica), más infraestructura y documentación.
- **Acoplamiento conocido:** `ERP_PROVIDERS` vive en el contrato (`types.ts`), así que sumar un ERP toca tres
  archivos fuera de su adaptador y no uno. Es chico y está documentado; no se movió para no tocar código cerca del
  cierre.
- **El contrato nació con la semántica de ERPNext:** documentos en borrador que confirma el ERP, un documento de
  preparación (Pick List) y la clave de idempotencia guardada en un campo propio. Un ERP que no tenga algo de eso no
  puede implementar esas operaciones. Para que eso no rompa nada, desde TRZ-121 cada adaptador declara sus
  **capacidades** (`ErpClient.capabilities`): el núcleo obligatorio es `healthcheck` + `pullMasterData`, y lo que no
  está soportado no se llama. El outbox lo cierra como «no aplica» sin reintentos, la sincronización trae solo los
  maestros y el panel muestra qué soporta el ERP conectado (`docs/erp-contract.md` §6.1). Así funciona Odoo.
- **Probar cuesta poco:** cada adaptador recibe `fetch` por constructor y la suite de contrato se corre sin red.

## Dónde está en el código

- Puerto y contrato: `src/lib/erp/client.ts`, `src/lib/erp/types.ts`, `src/lib/erp/validation.ts`
- Fábrica y configuración: `src/lib/erp/index.ts`, `src/lib/erp/config.ts`, `docs/erp-por-empresa.md`
- Adaptadores: `src/lib/erp/erpnext-client.ts`, `src/lib/erp/odoo-client.ts`, `src/lib/erp/mock-client.ts`
- Suite de contrato: `src/lib/erp/contract-suite.ts`, `src/lib/erp/contract.test.ts`
- Diagrama de componentes: `docs/arquitectura-erp-componentes.md` · Contrato: `docs/erp-contract.md`
