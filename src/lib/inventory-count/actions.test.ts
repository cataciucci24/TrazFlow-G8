import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ role: "warehouse_operator", calls: [] as unknown[][], rows: [] as Record<string, unknown>[], events: [] as Record<string, unknown>[], movements: [] as Record<string, unknown>[], failHistory: false, pallet: null as Record<string, unknown> | null, validWarehouse: true, validLocation: true }));
vi.mock("@/lib/auth/session", () => ({ requireUserProfile: async () => ({ role: m.role, companyId: "empresa-a" }), hasRole: (p: { role: string }, ...r: string[]) => r.includes(p.role) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async () => ({ data: m.pallet ? [{ pallet_id: m.pallet.id }] : [], error: null }), from: (table: string) => {
  m.calls.push(["from", table]);
  const chain = {
    select: (v: string) => { m.calls.push(["select", v]); return chain; },
    eq: (k: string, v: string) => { m.calls.push(["eq", k, v]); return chain; },
    in: (k: string, v: string[]) => { m.calls.push(["in", k, v]); return chain; },
    gte: (k: string, v: string) => { m.calls.push(["gte", k, v]); return chain; },
    order: (k: string) => { m.calls.push(["order", k]); return chain; },
    range: async (a: number, b: number) => ({ data: (table === "traceability_events" ? m.events : table === "movements" ? m.movements : m.rows).slice(a, b + 1), error: m.failHistory && table === "movements" ? new Error("historial") : null }),
    maybeSingle: async () => ({ data: table === "warehouses" ? (m.validWarehouse ? { code: "DEP" } : null) : table === "warehouse_locations" ? (m.validLocation ? { id: "loc" } : null) : m.pallet, error: null }),
  }; return chain;
} }) }));
vi.mock("@/lib/pallets/contents", () => ({ attachPalletContents: async (_: unknown, rows: unknown[]) => rows }));
vi.mock("@/lib/pallets/mapping", () => ({ PALLET_SELECT: "campos", mapPalletRow: (row: Record<string, unknown>) => ({ id: row.id, contents: row.contents }) }));
import { loadInventoryCount, resolveInventoryScan, reviewInventoryChanges } from "./actions";

const location = "10000000-0000-4000-8000-000000000001";
describe("conteo de inventario autorizado y sin escrituras", () => {
  beforeEach(() => { m.role = "warehouse_operator"; m.calls = []; m.rows = []; m.events = []; m.movements = []; m.failHistory = false; m.pallet = null; m.validWarehouse = true; m.validLocation = true; });
  it("lee más de mil pallets por empresa y depósito sin incluir entregados", async () => {
    m.rows = Array.from({ length: 1001 }, (_, id) => ({ id }));
    const result = await loadInventoryCount("DEP", location);
    expect(result.pallets).toHaveLength(1001);
    expect(Date.parse(result.finishedAt)).toBeGreaterThanOrEqual(Date.parse(result.startedAt));
    expect(m.calls).toContainEqual(["eq", "company_id", "empresa-a"]);
    expect(m.calls).toContainEqual(["eq", "warehouse_code", "DEP"]);
    expect(m.calls).toContainEqual(["eq", "current_location_id", location]);
    expect(m.calls).toContainEqual(["in", "status", ["in_warehouse", "assigned"]]);
    expect(m.calls.every(call => !["insert", "update", "delete", "rpc"].includes(String(call[0])))).toBe(true);
  });
  it("rechaza roles y alcances ajenos", async () => {
    m.role = "driver_operator"; await expect(loadInventoryCount("DEP", "")).rejects.toThrow("Sin permiso");
    expect(m.calls).toHaveLength(0);
    m.role = "warehouse_operator"; m.validLocation = false;
    await expect(loadInventoryCount("DEP", location)).rejects.toThrow("ubicación");
    m.validLocation = true; m.validWarehouse = false;
    await expect(resolveInventoryScan("QR", "OTRO", "")).rejects.toThrow("depósito");
  });
  it("rechaza códigos desconocidos o de otra empresa, otro depósito y pallets entregados", async () => {
    expect((await resolveInventoryScan("QR", "DEP", "")).pallet).toBeNull();
    expect(m.calls).toContainEqual(["eq", "company_id", "empresa-a"]);
    m.pallet = { id: "a", warehouse_code: "OTRO", status: "in_warehouse" };
    expect((await resolveInventoryScan("QR", "DEP", "")).error).toContain("otro depósito");
    m.pallet = { id: "a", warehouse_code: "DEP", status: "delivered" };
    expect((await resolveInventoryScan("QR", "DEP", "")).error).toContain("no figura");
  });
  it("conserva todos los contenidos de un pallet mixto y permite ubicación diferente", async () => {
    m.pallet = { id: "a", warehouse_code: "DEP", status: "assigned", contents: [{ id: 1 }, { id: 2 }] };
    expect((await resolveInventoryScan("QR", "DEP", location)).pallet?.contents).toHaveLength(2);
  });
  it("admite un conteo vacío y rechaza códigos inválidos", async () => {
    expect((await loadInventoryCount("DEP", "")).pallets).toEqual([]);
    expect((await resolveInventoryScan(" ", "DEP", "")).error).toContain("válido");
  });
  it("consulta movimientos relevantes por empresa, sin consultar QR de despacho", async () => {
    m.rows = [{ id: location, status: "in_warehouse", warehouse_code: "DEP", current_location_id: null }];
    m.events = [{ pallet_id: location }];
    const since = "2026-01-01T00:00:00.000Z";
    expect((await reviewInventoryChanges("DEP", "", since, [location])).movedIds).toEqual([location]);
    expect(m.calls).toContainEqual(["eq", "company_id", "empresa-a"]);
    expect(m.calls).toContainEqual(["eq", "pallets.company_id", "empresa-a"]);
    expect(m.calls).toContainEqual(["gte", "created_at", since]);
    expect(m.calls).toContainEqual(["in", "event_type", ["location_assigned", "location_changed", "pallet_returned", "reception", "delivery_confirmed"]]);
    expect(m.calls.every(call => !["insert", "update", "delete", "rpc"].includes(String(call[0])))).toBe(true);
  });
  it("si falla el historial, no informa ausencia de movimientos", async () => {
    m.rows = [{ id: location }]; m.failHistory = true;
    expect(await reviewInventoryChanges("DEP", "", "2026-01-01T00:00:00.000Z", [location])).toEqual({ available: false, movedIds: [], current: [] });
  });
});
