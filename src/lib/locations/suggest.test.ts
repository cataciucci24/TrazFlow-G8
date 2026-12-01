import { describe, expect, it } from "vitest";
import { suggestLocation } from "./suggest";
import type { WarehouseLocation } from "./types";
import type { Warehouse } from "@/lib/warehouses/types";

const warehouse: Warehouse = { code: "A", name: "A", active: true, sourceSystem: "trazflow", externalId: null, syncedAt: null };
const pallet = { status: "in_warehouse" as const, currentLocationId: null, warehouseCode: "A" };
const location = (id: string, capacity: number | null, company = "one", depot = "A"): WarehouseLocation => ({ id, company_id: company, warehouse_code: depot, code: id, aisle: id, rack: null, level: null, position: null, capacity });
const run = (locations: WarehouseLocation[], counts: Record<string, number> = {}) => suggestLocation(pallet, "one", [warehouse], locations, new Map(Object.entries(counts)));

describe("sugerencia de ubicación", () => {
  it("elige ubicación vacía con capacidad conocida", () => expect(run([location("A", 4)])).toMatchObject({ kind: "suggested", location: { id: "A" }, known: true }));
  it("ordena por porcentaje, no por cantidad", () => expect(run([location("A", 2), location("B", 10)], { A: 1, B: 2 })).toMatchObject({ location: { id: "B" } }));
  it("desempata por código y UUID de forma determinista", () => {
    const a = { ...location("2", 3), code: "A" }, b = { ...location("1", 3), code: "A" }, c = { ...location("0", 3), code: "B" };
    expect(run([a, c, b])).toMatchObject({ location: { id: "1" } });
  });
  it("excluye llenas, excedidas y ubicaciones de otro depósito o empresa", () => expect(run([location("A", 1), location("B", 1), location("C", 1, "other"), location("D", 1, "one", "B"), location("E", 1)], { A: 1, B: 2 })).toMatchObject({ location: { id: "E" } }));
  it("recurre a capacidad desconocida por menor cantidad", () => expect(run([location("A", 1), location("B", null), location("C", null)], { A: 1, B: 3, C: 1 })).toMatchObject({ location: { id: "C" }, known: false }));
  it("prefiere capacidad disponible a capacidad desconocida", () => expect(run([location("A", null), location("B", 10)], { B: 9 })).toMatchObject({ location: { id: "B" }, known: true }));
  it("informa depósito sin ubicaciones o todas completas", () => { expect(run([]).kind).toBe("no_locations"); expect(run([location("A", 1)], { A: 1 }).kind).toBe("full"); });
  it("no sugiere para depósito inactivo, pallet ubicado o estado no elegible", () => {
    expect(suggestLocation(pallet, "one", [{ ...warehouse, active: false }], [location("A", 1)], new Map()).kind).toBe("ineligible");
    expect(suggestLocation({ ...pallet, currentLocationId: "X" }, "one", [warehouse], [location("A", 1)], new Map()).kind).toBe("ineligible");
    expect(suggestLocation({ ...pallet, status: "delivered" }, "one", [warehouse], [location("A", 1)], new Map()).kind).toBe("ineligible");
  });
});
