import type { Pallet } from "@/lib/types";
import type { Warehouse } from "@/lib/warehouses/types";
import type { WarehouseLocation } from "./types";

type Suggestion = { kind: "suggested"; location: WarehouseLocation; count: number; known: boolean } | { kind: "ineligible" | "no_locations" | "full" };
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** The caller supplies a pallet obtained through the company-scoped query. */
export function suggestLocation(pallet: Pick<Pallet, "status" | "currentLocationId" | "warehouseCode"> | undefined, companyId: string, warehouses: Warehouse[], locations: WarehouseLocation[], counts: ReadonlyMap<string, number>): Suggestion {
  if (!pallet || !companyId || !pallet.warehouseCode || pallet.currentLocationId || !["in_warehouse", "assigned"].includes(pallet.status) || !warehouses.some((w) => w.code === pallet.warehouseCode && w.active)) return { kind: "ineligible" };
  const candidates = locations.filter((location) => location.company_id === companyId && location.warehouse_code === pallet.warehouseCode);
  if (!candidates.length) return { kind: "no_locations" };
  const tie = (a: WarehouseLocation, b: WarehouseLocation) => compareText(a.code, b.code) || compareText(a.id, b.id);
  const known = candidates.filter((l) => l.capacity !== null && l.capacity > (counts.get(l.id) ?? 0));
  known.sort((a, b) => (counts.get(a.id) ?? 0) / a.capacity! - (counts.get(b.id) ?? 0) / b.capacity! || tie(a, b));
  if (known.length) return { kind: "suggested", location: known[0], count: counts.get(known[0].id) ?? 0, known: true };
  const unknown = candidates.filter((l) => l.capacity === null);
  unknown.sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0) || tie(a, b));
  if (unknown.length) return { kind: "suggested", location: unknown[0], count: counts.get(unknown[0].id) ?? 0, known: false };
  return { kind: "full" };
}
