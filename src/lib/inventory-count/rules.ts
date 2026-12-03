import type { Pallet } from "@/lib/types";

export function classifyCountScan(pallet: Pallet, expected: readonly Pallet[], scanned: readonly Pallet[], location = ""): "duplicate" | "matched" | "different" {
  if (scanned.some(item => item.id === pallet.id)) return "duplicate";
  return expected.some(item => item.id === pallet.id) && (!location || pallet.currentLocationId === location) ? "matched" : "different";
}
