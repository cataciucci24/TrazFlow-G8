# 004 – ERPNext para la demo y Odoo como segundo adaptador

Estado: **aceptada**
Fecha: 23/11/2026 · Autora: Guillermina Breccia (persona 2) · Historias: US-ERP-02, TRZ-113, TRZ-118

## Contexto

Para demostrar la integración hacía falta un ERP real, accesible desde la app deployada en Vercel. El cliente que
entrevistamos usa Softplan, pero no teníamos confirmados API, archivos ni webhooks. Una propuesta anterior (US-C1:
Odoo + Edge Function) se reemplazó por el contrato neutral con adaptadores (ver ADR 003); queda en el historial de
git. En el Sprint 5 nos pidieron validar el diseño con una segunda integración acotada.

## Opciones consideradas

1. **Softplan, el ERP del cliente:** era lo más realista, pero sin acceso a una API no se podía construir ni
   demostrar nada.
2. **Solo el mock:** sirve para desarrollar, pero no demuestra una integración real (fue lo que nos marcaron en el
   Sprint 4).
3. **ERPNext (Frappe) autohospedado:** open source, API REST, documentos con estado (borrador, confirmado o anulado)
   que permiten que el ERP confirme lo que TrazFlow informa, y campos propios para guardar la clave de
   idempotencia.
4. **Odoo Community:** open source y muy usado, pero su API externa es JSON-RPC (deprecada: se elimina en Odoo 22),
   el stock vive por ubicación y no por depósito, y el vencimiento de lotes depende de un módulo.

## Decisión

- **ERPNext v16 como ERP principal de la demo**, en una VM de Oracle Cloud Always Free (ARM) con Docker, detrás de
  Caddy con HTTPS e IP reservada (TRZ-118).
- **Odoo 19 Community como segundo adaptador, de solo lectura** (`healthcheck` y `pullMasterData`), para validar que
  el contrato no depende de ERPNext. Las escrituras lanzan `ErpError("config")`.

## Consecuencias y trade-offs

- **Lo que Odoo no cumple tal cual quedó documentado** (`docs/erp-contract.md` §10): el stock se suma por depósito
  a partir de las ubicaciones; las cantidades se suman primero y después se descartan los saldos ≤ 0 (así los quants
  negativos no inflan el stock); no hay fecha de fabricación; algunas unidades ("g", "L", "Pack of 6") no las
  traduce la sincronización.
- **Las dos fuentes significan lo mismo:** Odoo informa la cantidad a mano, igual que ERPNext. Con lo disponible
  (a mano menos reservado) los dos ERP no serían comparables, y cuando Odoo soporte despachos lo reservado se
  descontaría dos veces, porque TrazFlow ya descuenta lo despachado en borrador (TRZ-100).
- **Riesgo conocido:** `/jsonrpc` deja de existir en Odoo 22. Migrar a la API nueva de Odoo afecta solo a
  `odoo-client.ts`.
- **Dependencia de infraestructura:** la demo depende de la VM de Oracle. Se mitigó con IP reservada, HTTPS y
  rotación de credenciales (TRZ-118); el plan B de la demo es parte de TRZ-126.

## Dónde está en el código

- `src/lib/erp/erpnext-client.ts`, `src/lib/erp/odoo-client.ts`
- `docs/erpnext-deploy.md`, `docs/odoo-deploy.md`, `infra/odoo/docker-compose.yml`, `scripts/odoo-seed.mjs`
- `docs/erp-contract.md` §8 (ERPNext) y §10 (Odoo)
