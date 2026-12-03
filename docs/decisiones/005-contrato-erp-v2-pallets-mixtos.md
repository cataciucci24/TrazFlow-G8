# 005 – Contrato ERP v2 para pallets mixtos

Estado: **aceptada** (integrada el 26/11/2026)
Fecha: 23/11/2026 · Autora: Guillermina Breccia (persona 2), acordada con persona 3 · Historia: TRZ-111 (ola 2)

## Contexto

Con TRZ-111 un pallet pasó a tener varios ítems (producto + lote + cantidad) con un único QR. El contrato v1 suponía
un pallet = un ítem: el despacho rechazaba un `palletCode` repetido y el reporte de carga al Pick List
(`PalletScanReport`) tenía un solo producto, lote y cantidad. Mientras tanto, la base rechazaba asociar pallets
mixtos a órdenes del ERP (protección `TM111`). Además, el outbox ya tenía eventos v1 guardados que no se podían
reescribir.

## Opciones consideradas

1. **Un reporte de Pick List por ítem:** no cambia la forma del contrato, pero si falla uno a la mitad el Pick List
   queda con medio pallet.
2. **Un reporte por pallet con `items[]`:** la carga y la reversión son una sola operación (todo o nada), pero
   cambia la forma del payload.
3. **Cambiar las formas sin versionar:** más simple, pero rompería los eventos v1 que ya estaban en el outbox.

## Decisión

Opción 2, con versionado:

- **`contractVersion` 2**, con validadores y adaptadores que **aceptan 1 y 2**. Los eventos v1 guardados se procesan
  tal cual (misma clave, mismo payload) y un scan v1 se normaliza a un solo ítem.
- **Despacho:** la identidad de cada línea es `palletCode + productExternalId + lotExternalId`. El `palletCode` puede
  repetirse; el mismo trío repetido es error.
- **Scan/unscan atómicos:** todas las filas del pallet se escriben en una sola operación, con la clave del scan en cada
  fila. El unscan saca todas las filas de esa clave, es decir, revierte lo que se cargó en el scan original aunque el
  pallet haya cambiado después.
- **Entrega:** nuevo tipo `content_mismatch` con lo esperado y lo detectado de cada diferencia. Lo que no se pudo
  identificar va como texto observado; nunca se inventa un ID del ERP.

## Consecuencias y trade-offs

- **Hay dos formas que mantener** mientras existan eventos v1. Es el costo de no reescribir el historial del outbox.
- **La sincronización acepta todas las versiones soportadas**, porque los datos de lectura tienen la misma forma en v1
  y v2. Este ajuste y la tolerancia de los validadores a elementos `null` surgieron en la review de persona 1.
- **Se coordinó por etapas:** contrato y adaptadores primero (persona 2), productores v2 sobre el outbox por empresa
  después (persona 3, sobre TRZ-112). La `TM111` se retiró recién después de probar todo junto
  (`20261126150000_trz111_enable_mixed_erp.sql`).

## Dónde está en el código

- Especificación con DTO y ejemplos: `docs/erp-contract-mixtos.md`
- `src/lib/erp/types.ts`, `src/lib/erp/validation.ts`, `src/lib/erp/erpnext-client.ts`, `src/lib/erp/mock-client.ts`
- Tests: `src/lib/erp/validation.test.ts`, `src/lib/erp/erpnext-mixed.test.ts`, `src/lib/erp/contract-suite.ts`
- Productores (persona 3): `supabase/migrations/20261124120000_trz111_erp_delivery_payloads.sql`
