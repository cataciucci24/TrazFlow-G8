import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ role: "warehouse_operator", error: null as null | { message: string }, calls: [] as unknown[][], data: "saved" as unknown }));
vi.mock("@/lib/auth/session", () => ({ requireUserProfile: async () => ({ role: m.role, companyId: "empresa-a" }), hasRole: (p: { role: string }, ...r: string[]) => r.includes(p.role) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async (name: string, args: unknown) => { m.calls.push([name, args]); return { data: m.data, error: m.error }; } }) }));
import { closeInventorySession, scanInventorySession, startInventorySession } from "./persistent-actions";
describe("escrituras de inventario persistente", () => {
  beforeEach(() => { m.role = "warehouse_operator"; m.error = null; m.calls = []; m.data = "saved"; });
  it("no confirma un escaneo ni un cierre si falla la escritura", async () => {
    m.error = { message: "red" };
    await expect(scanInventorySession("sesión", " QR ")).rejects.toThrow("No se pudo guardar");
    await expect(closeInventorySession("sesión")).rejects.toThrow("No se pudo cerrar");
  });
  it("propaga el duplicado y conserva espacios y ceros iniciales", async () => {
    m.data = [{ outcome: "duplicate", scanned_pallet_id: null }];
    expect(await scanInventorySession("sesión", " 001 ")).toEqual({ outcome: "duplicate", palletId: null });
    expect(m.calls).toEqual([["inventory_count_scan_result", { p_session: "sesión", p_code: " 001 " }]]);
  });
  it("rechaza roles sin permiso antes de llamar a la base", async () => {
    m.role = "driver_operator";
    await expect(startInventorySession("DEP", "")).rejects.toThrow("Sin permiso");
    expect(m.calls).toHaveLength(0);
  });
});
