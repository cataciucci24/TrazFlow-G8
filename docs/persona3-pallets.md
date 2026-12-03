# Pallets mixtos y reingresos

Un pallet puede llevar varios productos y lotes bajo un solo QR.

## Uso

### Armado

Logística: **Pallets → Armar pallet mixto**. Depósito: **Armar pallet** en el menú. La ruta es `/dashboard/pallets/armar`.

El formulario permite entre 1 y 100 ítems, de uno o varios productos/lotes, en el mismo depósito. No permite repetir un lote; se debe consolidar su cantidad en un ítem. La unidad viene del producto: unidades/cajas enteras, kilogramos con hasta dos decimales. Se usan lotes ya existentes; su alta conserva el flujo actual. La empresa con ERP utiliza lotes sincronizados y la base aplica el saldo de cada lote/depósito. Si falla un ítem, se revierte el pallet completo.

Los pallets anteriores se migran a un ítem, conservando QR, estado y cantidades desconocidas (`null`). El puente mantiene funcionando las altas y ediciones monolote existentes. El formulario de edición monolote no modifica pallets mixtos.

### Despacho y recepción

Cada asociación a una orden toma una copia de los ítems esperados. Al escanear se muestran producto/lote/cantidad esperados y se confirma lo detectado, pudiendo corregir SKU, lote y cantidad, quitar faltantes o agregar sobrantes. La comparación usa producto/lote/cantidad, independientemente del orden de las filas.

En despacho, una diferencia deja el pallet pendiente; si estaba validado, invalida esa validación. Hay que corregir y volver a escanear antes de confirmar. En recepción, el chofer registra las cantidades detectadas y la diferencia queda persistida como `content_mismatch`, con estado de entrega con diferencia. Los reintentos no duplican el procesamiento.

Las firmas anteriores de `validate_order_pallet` y `confirm_delivery_pallet` conservan compatibilidad con un ítem. Para mixtos exigen el contenido explícito mediante `validate_order_pallet_items` y `confirm_delivery_pallet_items`. Las funciones internas no tienen permiso de ejecución desde la API. Las antiguas RPC de recepción del operador de distribuidor ya fueron eliminadas por las migraciones previas; el flujo vigente pertenece al chofer asignado.

### Reingreso

Logística: **Pallets → Reingresar pallet**. Solo `logistics_manager` activo de la empresa puede ejecutarlo. Requiere QR y motivo no vacío, de hasta 1.000 caracteres.

Se aceptan `delivered` y `delivery_discrepancy`, y `received` histórico. Se registra la devolución **completa del contenido del pallet**, sin modificar cantidades ni borrar asociaciones, recepciones o movimientos anteriores. No es un flujo de devoluciones parciales ni de ajuste de diferencias de stock. La orden anterior conserva su contenido esperado/detectado. Un reintento estando en depósito no duplica auditoría.

El pallet vuelve a `in_warehouse`, al depósito original activo y sin posición física asignada. Se ubica después por el flujo existente de ubicaciones. Aparece nuevamente entre los disponibles para asociar a otra orden. Con lotes ERP se conserva el tope por saldo: el ERP debe reflejar el stock devuelto antes de admitirlo en depósito; la RPC no inventa saldo ERP ni realiza transferencias entre depósitos.

En órdenes del ERP también se pueden despachar pallets mixtos. Ver [contrato de pallets mixtos](erp-contract-mixtos.md).

## Para desarrollo

Toda lectura de contenido desde la aplicación pasa por `src/lib/pallets/contents.ts`:

```ts
const contentsByPallet = await getPalletContents(db, palletIds, companyId);
const palletsWithContents = await attachPalletContents(db, palletHeaders);
const relationsWithContents = await attachExpectedPalletContents(db, orderRelations);
```

`getPalletContents` devuelve un `Map<palletId, PalletContent[]>`. Deduplica IDs, divide consultas en grupos de 100 y pagina de a 500 ítems. Las consultas usan el cliente autenticado y respetan RLS. Un error de consulta se propaga; no se disfraza de contenido vacío.

`attachExpectedPalletContents` usa `order_pallets.expected_items`, con identidades y cantidades de esa orden. Se usa en el detalle de órdenes y los pronósticos para que reingresar o editar un pallet no cambie cantidades históricas. La descripción del producto/lote sigue siendo la del catálogo vigente.

No leer el contenido desde `pallets.batch_id` o `pallets.quantity`: esas columnas quedan como puente del primer ítem para los flujos monolote existentes. No representan todo el pallet ni una cantidad total. La fuente actual es `pallet_items` a través de `pallet_contents`. Las RPC de lectores QR, entregas y trazabilidad también fueron adaptadas; las RPC de escritura conservan controles transaccionales en la base.

`Pallet.contents` contiene los ítems. Los campos escalares de `Pallet` permanecen por compatibilidad: en mixtos, `productName` indica que es mixto y `quantity` es `null`. Usar los ítems para sumar cantidades **por unidad**, buscar productos/lotes o mostrar detalle. `itemId` es opaco: no asumir que coincide con el ID del pallet. El QR sigue siendo exclusivamente `pallet.qrCode`.

La consulta `get_lot_traceability` incluye los ítems secundarios de un mixto. Los eventos de recepción guardan `expected_items`, `detected_items` y `normalized_items`; los de reingreso guardan motivo, estado anterior, depósito y contenido completo. No reemplazar el historial al construir las nuevas líneas de tiempo.

## Pruebas

`npm run test:e2e:pallets` prueba el recorrido en el navegador y `npm run test:sql`, las reglas de la base. Ver [pruebas de pallets mixtos](testing-pallets-mixtos.md).
