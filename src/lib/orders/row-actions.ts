import type { RowAction } from "@/components/ui/row-actions-menu";
import type { OrderStatus } from "@/lib/types";

/** Estados con despacho confirmado: desde ahí la orden tiene remito (TRZ-51). */
const DISPATCHED: OrderStatus[] = ["confirmed", "delivered", "delivered_with_discrepancy"];

/** Tope de etiquetas por hoja de impresión (parsePalletSelection). */
export const MAX_LABELS = 60;

/**
 * Acciones del menú "⋯" de una orden (rediseño). Solo las que la app ya resuelve; las que no aplican a esa orden se
 * muestran deshabilitadas con el motivo, en lugar de desaparecer.
 */
export function orderRowActions(
  order: { id: string; status: string; source_system: string | null; external_id: string | null; palletIds: string[] },
  isLogisticsManager: boolean,
): RowAction[] {
  const actions: RowAction[] = [{ label: "Ver detalle", href: `/dashboard/orders/${order.id}` }];
  actions.push(DISPATCHED.includes(order.status as OrderStatus)
    ? { label: "Ver remito", href: `/dashboard/orders/${order.id}/remito` }
    : { label: "Ver remito", disabledReason: "se genera al confirmar el despacho" });
  if (!isLogisticsManager) return actions;
  const noPallets = "la orden no tiene pallets asociados";
  actions.push(order.palletIds.length
    ? {
        label: order.palletIds.length > MAX_LABELS ? `Imprimir etiquetas (primeros ${MAX_LABELS})` : "Imprimir etiquetas",
        href: `/dashboard/pallets/print?ids=${order.palletIds.slice(0, MAX_LABELS).join(",")}`,
      }
    : { label: "Imprimir etiquetas", disabledReason: noPallets });
  actions.push(order.palletIds.length
    ? { label: "Exportar trazabilidad (Excel)", href: `/dashboard/traceability/export?orden=${order.id}`, download: true }
    : { label: "Exportar trazabilidad (Excel)", disabledReason: noPallets });
  if (order.source_system === "erp" && order.external_id) {
    actions.push({ label: "Ver reporte al ERP", href: `/dashboard/integrations?tab=actividad&q=${encodeURIComponent(order.external_id)}` });
  }
  return actions;
}
