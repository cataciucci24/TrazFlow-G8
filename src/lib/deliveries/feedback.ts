import type { ObservedPalletItem } from "@/lib/pallets/item-input";
import type { DeliveryPallet, DeliveryResult } from "@/lib/deliveries/types";

export type FeedbackTone = "success" | "warning" | "danger";
export type DeliveryFeedback = { tone: FeedbackTone; title: string; detail: string };

type ExpectedItem = { productSku: string; batchNumber: string; quantity: number | null };

/** ¿Lo que contó el chofer difiere de lo que tenía que llegar? (mismo producto y lote, otra cantidad, o falta/sobra un ítem). */
export function hasItemDifference(expected: readonly ExpectedItem[], observed: readonly ObservedPalletItem[] | undefined): boolean {
  if (!observed) return false;
  const key = (item: { productSku: string; batchNumber: string }) => `${item.productSku}\u0000${item.batchNumber}`;
  const counted = new Map(observed.map((item) => [key(item), item.quantity]));
  if (counted.size !== expected.length) return true;
  return expected.some((item) => !counted.has(key(item)) || counted.get(key(item)) !== item.quantity);
}

/**
 * Respuesta grande y clara después de cada escaneo en la entrega. La base contesta "delivered" tanto si el pallet
 * llegó bien como si llegó con diferencia; `withIssue` dice cuál de las dos registró el chofer.
 */
export function deliveryFeedback(result: DeliveryResult, withIssue: boolean): DeliveryFeedback {
  switch (result.outcome) {
    case "delivered":
      return withIssue
        ? { tone: "warning", title: "Incidencia registrada", detail: "El pallet quedó entregado con la diferencia anotada. Logística ya la ve." }
        : { tone: "success", title: "Pallet entregado", detail: "Llegó completo y en buen estado." };
    case "already_processed":
      return { tone: "success", title: "Ya estaba registrado", detail: result.message };
    case "surplus_recorded":
    case "wrong_order":
      return { tone: "warning", title: "Diferencia registrada", detail: result.message };
    default:
      return { tone: "danger", title: "No se pudo registrar", detail: result.message };
  }
}

/** Vibración corta para un pallet bien entregado y doble para una incidencia o un error. */
export function feedbackVibration(tone: FeedbackTone): number | number[] {
  return tone === "success" ? 60 : [120, 80, 120];
}

/** Resumen de una entrega ya cerrada: "Entrega cerrada: 1 pallet entregado y 1 con incidencia." */
export function deliveryClosingSummary(pallets: readonly Pick<DeliveryPallet, "deliveryOutcome">[]): string {
  const delivered = pallets.filter((pallet) => pallet.deliveryOutcome === "delivered").length;
  const withIssue = pallets.filter((pallet) => pallet.deliveryOutcome !== null && pallet.deliveryOutcome !== "delivered").length;
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const parts = [
    delivered > 0 ? plural(delivered, "pallet entregado", "pallets entregados") : null,
    withIssue > 0 ? `${withIssue} con incidencia` : null,
  ].filter(Boolean);
  return parts.length ? `Entrega cerrada: ${parts.join(" y ")}.` : "Entrega cerrada.";
}
