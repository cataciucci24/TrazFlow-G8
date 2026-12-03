import { expect, test } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAuthState, safeDestination } from "./mfa";

function client(aal: string, factors: { status: string }[], options: { userId?: string; error?: boolean } = {}) {
  return { auth: {
    getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }),
    getUser: async () => ({ data: { user: { id: "user", factors } }, error: options.error ? new Error("offline") : null }),
    getClaims: async () => ({ data: { claims: { sub: options.userId ?? "user", role: "authenticated", aal } }, error: null }),
  } } as unknown as SupabaseClient;
}
test("MFA opcional exige AAL2 solo con factor verificado", async () => {
  expect((await readAuthState(client("aal1", [])))?.requiresMfa).toBe(false);
  expect((await readAuthState(client("aal1", [{ status: "unverified" }])))?.requiresMfa).toBe(false);
  expect((await readAuthState(client("aal1", [{ status: "verified" }])))?.requiresMfa).toBe(true);
  expect((await readAuthState(client("aal2", [{ status: "verified" }])))?.requiresMfa).toBe(false);
});
test("errores, claims inconsistentes y AAL inválido no conceden acceso", async () => {
  await expect(readAuthState(client("aal1", [], { error: true }))).rejects.toThrow();
  await expect(readAuthState(client("aal1", [], { userId: "other" }))).rejects.toThrow();
  await expect(readAuthState(client("aal3", []))).rejects.toThrow();
});
test("solo conserva destinos internos permitidos", () => {
  expect(safeDestination("/dashboard/orders?x=1")).toBe("/dashboard/orders?x=1");
  for (const path of ["https://evil.test", "//evil.test", "/\\evil.test", "/auth/verify", "/dashboard/../login"]) expect(safeDestination(path)).toBe("/complete-registration");
});
