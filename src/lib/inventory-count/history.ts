import type { Pallet } from "@/lib/types";

/** Eventos verificados como cambios físicos o de estado, no lecturas de QR. */
export const PHYSICAL_EVENTS = ["location_assigned", "location_changed", "pallet_returned", "reception", "delivery_confirmed"] as const;
export type CurrentPallet = { id: string; status: string; warehouse_code: string | null; current_location_id: string | null };
export type InventoryReview = { available: boolean; movedIds: string[]; current: CurrentPallet[] };

/** La ausencia de un evento no garantiza que no existió un movimiento. */
export function requiresReview(pallet: Pallet, review: InventoryReview | null): boolean {
  return createReviewPredicate(review)(pallet);
}

/** Índices compartidos para no recorrer todo el historial por cada pallet. */
export function createReviewPredicate(review: InventoryReview | null): (pallet: Pallet) => boolean {
  if (!review?.available) return () => true;
  const currentById = new Map(review.current.map(item => [item.id, item]));
  const moved = new Set(review.movedIds);
  return pallet => {
    const current = currentById.get(pallet.id);
    return moved.has(pallet.id) || !current || current.status !== pallet.status ||
      current.warehouse_code !== (pallet.warehouseCode ?? null) || current.current_location_id !== (pallet.currentLocationId ?? null);
  };
}
