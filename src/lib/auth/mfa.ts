import type { SupabaseClient, User } from "@supabase/supabase-js";

export type AuthState = { user: User; requiresMfa: boolean; aal: "aal1" | "aal2" };

/** Verifica el JWT y consulta los factores vigentes en Auth, no en la cookie. */
export async function readAuthState(client: SupabaseClient): Promise<AuthState | null> {
  const session = await client.auth.getSession();
  if (session.error) throw session.error;
  const token = session.data.session?.access_token;
  if (!token) return null;
  const [identity, verified] = await Promise.all([
    client.auth.getUser(token),
    client.auth.getClaims(token),
  ]);
  if (identity.error) throw identity.error;
  if (verified.error) throw verified.error;
  const user = identity.data.user;
  const claims = verified.data?.claims;
  if (!user || !claims || claims.sub !== user.id || claims.role !== "authenticated" ||
      (claims.aal !== "aal1" && claims.aal !== "aal2")) {
    throw new Error("No se pudo verificar la sesión.");
  }
  const aal = claims.aal === "aal2" ? "aal2" : "aal1";
  return { user, aal, requiresMfa: (user.factors ?? []).some(f => f.status === "verified") && aal !== "aal2" };
}

/** Solo aceptamos destinos propios de la aplicación; nunca URLs externas. */
export function safeDestination(value: string | null | undefined, fallback = "/complete-registration"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, "https://trazflow.invalid");
    if (url.origin !== "https://trazflow.invalid" || !(url.pathname === "/dashboard" || url.pathname.startsWith("/dashboard/") || url.pathname === "/complete-registration" || url.pathname === "/access-status")) return fallback;
    return url.pathname + url.search;
  } catch { return fallback; }
}
