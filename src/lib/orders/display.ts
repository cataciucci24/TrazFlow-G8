import type { OrderStatus } from "@/lib/types";

/**
 * Identificador de una orden para mostrar en pantalla, el mismo para logística, depósito y chofer.
 *
 * Si la orden vino del ERP se muestra su número allá (por ejemplo `SAL-ORD-2026-00012`), que es el que la empresa
 * ya usa para hablar de ese pedido. Si no, un código corto con el comienzo del id interno. Un id numérico del ERP
 * (Odoo) lleva "N.º" para que no parezca una cantidad.
 */
export function orderDisplayCode(order: { id: string; sourceSystem?: string | null; externalId?: string | null }): string {
  const external = order.sourceSystem === "erp" ? order.externalId?.trim() : null;
  if (external) return /^\d+$/.test(external) ? `N.º ${external}` : external;
  return order.id.slice(0, 8).toUpperCase();
}

/** Fecha `YYYY-MM-DD` de la base, en formato argentino (sin pasar por la zona horaria del navegador). */
export function formatOrderDate(value: string | null | undefined): string {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "—";
}

export type OrderStepState = "done" | "current" | "warning" | "upcoming";
export type OrderStep = { id: "pending" | "validation" | "transit" | "delivered"; label: string; state: OrderStepState };

/**
 * Recorrido de una orden en cuatro pasos, para la línea de estados del detalle. Una discrepancia en la carga o en la
 * entrega marca su paso como advertencia en lugar de "actual".
 */
export function orderSteps(status: OrderStatus): OrderStep[] {
  const position: Record<OrderStatus, number> = {
    draft: 0, validating: 1, has_discrepancy: 1, confirmed: 2, delivered: 3, delivered_with_discrepancy: 3,
  };
  const reached = position[status];
  const warning = status === "has_discrepancy" || status === "delivered_with_discrepancy";
  const steps: Omit<OrderStep, "state">[] = [
    { id: "pending", label: "Pendiente" },
    { id: "validation", label: status === "has_discrepancy" ? "Con discrepancia" : "Validación en depósito" },
    { id: "transit", label: "En tránsito" },
    { id: "delivered", label: status === "delivered_with_discrepancy" ? "Entregada con diferencia" : "Entregada" },
  ];
  return steps.map((step, index) => ({
    ...step,
    state: index < reached || (index === reached && status === "delivered")
      ? "done"
      : index === reached ? (warning ? "warning" : "current") : "upcoming",
  }));
}
