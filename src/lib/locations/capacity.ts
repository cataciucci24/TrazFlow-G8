import type { Pallet } from "@/lib/types";

export function parseCapacity(value: FormDataEntryValue | null): number | null | undefined {
  if (value === null || (typeof value === "string" && value.trim() === "")) return null;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value.trim())) return undefined;
  const number = Number(value.trim());
  return Number.isSafeInteger(number) && number <= 2147483647 ? number : undefined;
}

export function occupancyCounts(pallets: Pick<Pallet, "status" | "currentLocationId">[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const pallet of pallets) {
    if (pallet.currentLocationId && (pallet.status === "in_warehouse" || pallet.status === "assigned")) {
      counts.set(pallet.currentLocationId, (counts.get(pallet.currentLocationId) ?? 0) + 1);
    }
  }
  return counts;
}

export function occupancy(count: number, capacity: number | null) {
  if (capacity === null) return { label: "Capacidad sin definir", percent: null, color: "bg-stone-400" };
  const percent = count / capacity * 100;
  if (count === 0) return { label: "Vacía", percent, color: "bg-emerald-500" };
  if (percent < 80) return { label: "Disponible", percent, color: "bg-emerald-500" };
  if (percent < 100) return { label: "Casi completa", percent, color: "bg-amber-500" };
  if (percent === 100) return { label: "Completa", percent, color: "bg-orange-500" };
  return { label: "Capacidad excedida", percent, color: "bg-red-600" };
}
