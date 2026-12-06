import type { Lot, Pallet } from "@/lib/types";
import { TableShell } from "@/components/ui/design-system";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";

const DATE_FORMATTER = new Intl.DateTimeFormat("es-AR", { dateStyle: "short" });
const formatQuantity = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 20 });

function lotKey(productSku: string, batchNumber: string) {
  return JSON.stringify([productSku, batchNumber]);
}

type LotsTableProps = {
  lots: Lot[];
  pallets: Pallet[];
};

/** Lista todos los lotes de la empresa, agregando la cantidad de sus pallets ya cargados. */
export function LotsTable({ lots, pallets }: LotsTableProps) {
  const palletsByLot = new Map<string, Pallet[]>();
  for (const pallet of pallets) {
    const key = lotKey(pallet.productSku, pallet.batchNumber);
    const group = palletsByLot.get(key);
    if (group) group.push(pallet);
    else palletsByLot.set(key, [pallet]);
  }

  return (
    <TableShell label="Lotes registrados" mobileLayout="rows">
      <table className="data-table min-w-[640px]" aria-label="Lotes registrados">
        <thead>
          <tr>
            {["Lote", "Producto", "SKU", "Vencimiento", "Pallets", "Cantidad total", "Acciones"].map((heading) => (
              <th key={heading} scope="col" className={["Pallets", "Cantidad total"].includes(heading) ? "text-right" : undefined}>{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)]">
          {lots.map((lot) => {
            const lotPallets = palletsByLot.get(lotKey(lot.productSku, lot.batchNumber)) ?? [];
            const total = lotPallets.reduce((sum, pallet) => sum + (pallet.quantity ?? 0), 0);

            return (
              <tr key={lot.id}>
                <td data-label="Lote" className="mobile-primary code max-w-48 break-words font-semibold text-[var(--ink)]">{lot.batchNumber}</td>
                <td data-label="Producto" className="mobile-wide max-w-64 break-words font-medium">{lot.productName}</td>
                <td data-label="SKU" className="code max-w-48 break-words text-[var(--ink-2)]">{lot.productSku}</td>
                <td data-label="Vencimiento" className="mobile-priority text-[var(--ink-3)]">{lot.expirationDate ? DATE_FORMATTER.format(new Date(`${lot.expirationDate}T00:00:00`)) : "—"}</td>
                <td data-label="Pallets" className="text-right num">{lotPallets.length}</td>
                <td data-label="Cantidad total" className="text-right num">
                  {total > 0 ? `${formatQuantity.format(total)} ${lot.unitOfMeasure}` : "Sin definir"}
                </td>
                <td className="mobile-actions text-right">
                  <RowActionsMenu
                    label={`Acciones del lote ${lot.batchNumber}`}
                    actions={[{ label: "Ver trazabilidad", href: `/dashboard/traceability?view=lotes&lote=${encodeURIComponent(lot.batchNumber)}` }]}
                  />
                </td>
              </tr>
            );
          })}
          {lots.length === 0 && (
            <tr><td colSpan={7} className="table-empty">Todavía no hay lotes registrados.</td></tr>
          )}
        </tbody>
      </table>
    </TableShell>
  );
}
