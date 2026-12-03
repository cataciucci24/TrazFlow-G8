import { describe, expect, it } from "vitest";
import type { Pallet } from "@/lib/types";
import { PHYSICAL_EVENTS, requiresReview } from "./history";

const pallet = { id: "a", status: "in_warehouse", warehouseCode: "DEP", currentLocationId: "loc" } as Pallet;
const current = { id: "a", status: "in_warehouse", warehouse_code: "DEP", current_location_id: "loc" };

describe("evidencia de movimientos de inventario", () => {
  it("mantiene pendiente sin afirmar que está perdido cuando no hay evidencia", () => {
    expect(requiresReview(pallet, { available: true, movedIds: [], current: [current] })).toBe(false);
  });
  it("marca para revisión movimientos posteriores y cambios de estado, depósito o ubicación", () => {
    expect(requiresReview(pallet, { available: true, movedIds: ["a"], current: [current] })).toBe(true);
    for (const change of [{ status: "in_transit" }, { warehouse_code: "OTRO" }, { current_location_id: "otra" }]) {
      expect(requiresReview(pallet, { available: true, movedIds: [], current: [{ ...current, ...change }] })).toBe(true);
    }
  });
  it("trata como incierto el fallo de historial o un pallet no disponible", () => {
    expect(requiresReview(pallet, null)).toBe(true);
    expect(requiresReview(pallet, { available: false, movedIds: [], current: [] })).toBe(true);
    expect(requiresReview(pallet, { available: true, movedIds: [], current: [] })).toBe(true);
  });
  it("no trata el escaneo de despacho como movimiento físico", () => {
    expect(PHYSICAL_EVENTS).not.toContain("qr_scan");
    expect(PHYSICAL_EVENTS).toContain("location_changed");
  });
});
