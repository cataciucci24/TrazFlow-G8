# Remito digital y pallets mixtos

## Uso

Logística y depósito abren una orden despachada y eligen su remito. El chofer ve el de sus órdenes.
Se puede imprimir o guardar con la impresión PDF del navegador. El QR apunta al
detalle autenticado de la orden; no concede acceso público a destinatarios.
Es una constancia operativa, sin CAI/CAE ni validez fiscal.

Al confirmar el despacho, el trigger emite un único número correlativo por empresa
y guarda emisor, destinatario, orden, responsable, chofer e ítems. El contenido
sale del snapshot `order_pallets.expected_items`, no de las columnas escalares
del pallet. Así un mixto incluye todas sus líneas y un reingreso no cambia el
contenido de un despacho anterior. Los totales se separan por unidad y el número
de pallets cuenta cada QR una vez. El remito emitido no se edita.

## Prueba

`npm run test:sql` comprueba que el remito incluya todos los ítems, no se duplique ni se modifique, y respete la
empresa y el rol.
