import { InlineAlert, Panel } from "@/components/ui/design-system";
import { differenceWarning, type OrderProductComparison } from "@/lib/orders/lines";

const FORMAT = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

/**
 * Pedido del ERP frente a lo armado, línea por línea (TRZ-100), con la forma del rediseño: producto, armado sobre
 * pedido, lo que falta o sobra y una barra de avance. Mismos datos que OrderLinesSummary.
 */
export function OrderLinesPanel({ hasLines, rows, palletCount }: { hasLines: boolean; rows: OrderProductComparison[]; palletCount: number }) {
  if (!hasLines) {
    return <InlineAlert variant="info" announce={false}>Esta orden se importó sin líneas del ERP.</InlineAlert>;
  }
  const complete = rows.filter((row) => row.difference === 0).length;
  return (
    <Panel title="Pedido del ERP" description="Lo que pide la orden en el ERP comparado con los pallets asociados." flush
      footer={<span>{complete} de {rows.length} {rows.length === 1 ? "producto coincide" : "productos coinciden"} · {palletCount} {palletCount === 1 ? "pallet" : "pallets"}</span>}>
      <ul className="list order-lines" aria-label="Pedido y armado por producto">
        {rows.map((row) => {
          const warning = differenceWarning(row);
          const ratio = row.requested > 0 ? Math.min(1, row.built / row.requested) : row.built > 0 ? 1 : 0;
          return (
            <li key={row.productId} className="line-row">
              <div className="min-w-0">
                <p className="line-name">{row.productName}</p>
                <p className="line-meta">SKU <span className="code">{row.productSku}</span></p>
              </div>
              <p className="line-nums">
                {FORMAT.format(row.built)} / {FORMAT.format(row.requested)} {row.unitOfMeasure}
                <small className={warning ? "line-nums-warning" : undefined}>{warning ?? "completo"}</small>
              </p>
              <div className="line-bar" role="progressbar" aria-label={`${row.productName}: armado`}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}
                aria-valuetext={`${FORMAT.format(row.built)} de ${FORMAT.format(row.requested)} ${row.unitOfMeasure}`}>
                <span className="track"><i style={{ width: `${ratio * 100}%` }} /></span>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
