# Trazabilidad y alertas

## Historial

- **Pallet:** logística y depósito ven sus movimientos, escaneos, despacho, entrega y reingresos en orden.
- **Lote:** logística ve los pallets que lo contienen, incluso si son mixtos.
- **Exportar:** el historial se descarga en Excel. El PDF se guarda con la impresión del navegador.

## Alertas

Solo las ve logística, en **Alertas**.

| Alerta | Crítica | Precaución | Próxima |
| --- | --- | --- | --- |
| Vencimiento | Hasta 30 días | Hasta 60 días | Hasta 90 días |
| Stock de una distribuidora | Alcanza hasta 7 días | Alcanza hasta 14 días | No aplica |

Cada empresa puede cambiar los días de vencimiento. La alerta de stock usa el stock y el consumo diario cargados.

## Mercadería inmovilizada

Muestra los pallets sin actividad durante 7, 15, 30, 60 o 90 días. Toma el último movimiento o el alta del pallet.

- **Con ERP:** sugiere mover stock cuando un depósito tiene menos de la mitad que otro del mismo producto.
- **Sin ERP:** sugiere enviar pallets quietos a distribuidoras con poco stock.

Las sugerencias no mueven pallets.
