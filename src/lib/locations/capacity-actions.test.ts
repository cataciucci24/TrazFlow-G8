import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ role: "logistics_manager", error: null as null | { code: string; message: string }, calls: [] as Array<[string, unknown]> }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requireUserProfile: async () => ({ role: m.role, companyId: "company" }), hasRole: (p: { role: string }, ...roles: string[]) => roles.includes(p.role) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async (name: string, args: unknown) => { m.calls.push([name, args]); return { error: m.error, data: [{ created: 1, skipped: 0, rejected: 0 }] }; }, from: () => {
  const query = { select: () => query, eq: () => query, limit: async () => ({ data: [{ code: "DEP-01", layout: [{ label: "Sector" }], active: true }], error: null }), insert: async (value: unknown) => { m.calls.push(["insert", value]); return { error: m.error }; } };
  return query;
} }) }));
import { createLocation, generateLocations, updateLocationCapacity } from "./actions";

const initial = { error: null, success: null };
function edit(value: string, expected = "") {
  const form = new FormData(); form.set("locationId", "67000000-0000-0000-0000-000000000101"); form.set("capacity", value); form.set("expectedCapacity", expected); return form;
}
describe("acciones de capacidad", () => {
  beforeEach(() => { m.role = "logistics_manager"; m.error = null; m.calls = []; });
  it("establece o elimina capacidad usando el valor anterior", async () => {
    expect((await updateLocationCapacity(initial, edit("3", "5"))).success).toBeTruthy();
    expect(m.calls[0][1]).toMatchObject({ p_capacity: 3, p_expected_capacity: 5 });
    await updateLocationCapacity(initial, edit("", "3"));
    expect(m.calls[1][1]).toMatchObject({ p_capacity: null, p_expected_capacity: 3 });
  });
  it("rechaza operadores y entradas inválidas antes de llamar a la RPC", async () => {
    m.role = "warehouse_operator"; expect((await updateLocationCapacity(initial, edit("3"))).error).toMatch(/Solo logística/);
    m.role = "logistics_manager"; expect((await updateLocationCapacity(initial, edit("0"))).error).toBeTruthy();
    expect(m.calls).toHaveLength(0);
  });
  it.each([["40001", /cambió/], ["PT404", /no existe/], ["42501", /permisos/]])("traduce %s", async (code, message) => {
    m.error = { code, message: "error" }; expect((await updateLocationCapacity(initial, edit("3"))).error).toMatch(message);
  });
  it("envía capacidad común al generador", async () => {
    const form = new FormData(); form.set("warehouseCode", "DEP-01"); form.set("layout", JSON.stringify([{ label: "Sector" }])); form.set("start0", "A"); form.set("end0", "B"); form.set("capacity", "4");
    expect((await generateLocations(initial, form)).success).toBeTruthy();
    expect(m.calls[0][1]).toMatchObject({ p_items: [{ capacity: 4 }, { capacity: 4 }] });
  });
  it("crea para logística mediante RPC y mantiene el alta individual del operador", async () => {
    const form = new FormData(); form.set("warehouseCode", "DEP-01"); form.set("code", "A1"); form.set("aisle", "A"); form.set("capacity", "4");
    expect((await createLocation(initial, form)).success).toBeTruthy();
    expect(m.calls[0]).toMatchObject(["create_location_with_capacity", { p_capacity: 4 }]);
    m.role = "warehouse_operator"; m.calls = [];
    expect((await createLocation(initial, form)).error).toMatch(/Solo logística/);
    expect(m.calls).toHaveLength(0);
    form.delete("capacity"); expect((await createLocation(initial, form)).success).toBeTruthy();
    expect(m.calls[0][0]).toBe("insert");
  });
});
