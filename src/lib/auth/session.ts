import { cache } from "react";
import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getAccessRequest } from "@/lib/access-requests/queries";
import type { UserProfile, UserRole } from "@/lib/types";
import { canAccessDashboard, toUserProfile, type StoredUserProfile } from "@/lib/auth/profile";
import { getSubscriptionAccess } from "@/lib/plans/payments-query";
import { readAuthState } from "@/lib/auth/mfa";

/**
 * Capa de acceso a la sesión (Data Access Layer).
 *
 * Todo Server Component / Server Action que toque datos privados tiene que
 * pasar por acá: el proxy sirve para redirigir rápido, pero la verificación
 * real va lo más cerca posible del dato.
 *
 * `cache()` de React deduplica las llamadas dentro de un mismo request, así
 * podemos pedir el perfil en varios componentes sin pegarle N veces a la base.
 */

/** Usuario autenticado (tabla auth.users), o null si no hay sesión. */
export const getAuthState = cache(async () => {
  const supabase = await createClient();
  return readAuthState(supabase);
});

export const getUser = cache(async (): Promise<User | null> => (await getAuthState())?.user ?? null);

export async function requireMfa(): Promise<User> {
  let state;
  try { state = await getAuthState(); } catch { redirect("/auth/error"); }
  if (!state) redirect("/login");
  if (state.requiresMfa) redirect("/auth/verify");
  return state.user;
}

/**
 * Perfil completo del usuario logueado (name, role, company_id).
 *
 * Devuelve null SOLO cuando no hay sesión o cuando realmente no existe la fila
 * en `users`. Si la query falla (permisos, recursión en una policy de RLS, etc.)
 * lanzamos el error en vez de devolver null: son problemas de configuración de
 * la base, y disfrazarlos de "perfil inexistente" hace imposible diagnosticarlos.
 */
export const getUserProfile = cache(async (): Promise<StoredUserProfile | null> => {
  let state;
  try { state = await getAuthState(); } catch { redirect("/auth/error"); }
  if (!state) return null;
  if (state.requiresMfa) redirect("/auth/verify");
  const user = state.user;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("users")
    .select("id, company_id, name, email, role, revoked_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    throw new Error(
      `No se pudo leer el perfil de ${user.id} en la tabla users ` +
        `(${error.code}: ${error.message}). Revisá los GRANT y las policies de RLS.`,
      { cause: error },
    );
  }

  if (!data) return null;

  // El rol se valida en vez de castearse: la base puede tener roles históricos
  // que la UI no conoce (ver toUserProfile).
  return toUserProfile(data);
});

/**
 * Igual que getUser(), pero corta el render y manda a /login si no hay sesión.
 * Usar en layouts/páginas privadas y al principio de cada Server Action.
 */
export async function requireUser(): Promise<User> {
  return requireMfa();
}

/**
 * Igual que getUserProfile(), pero exige sesión + perfil cargado.
 * Sin perfil operativo, una solicitud permite consultar su estado, no entrar
 * al dashboard. Sin solicitud se conserva el error de perfil incompleto.
 * Un perfil revocado (TRZ-38) o con un rol que ya no existe (TRZ-91) tampoco
 * entra: /access-status le explica por qué. Lo mismo vale para una empresa cuya
 * suscripción cancelada ya llegó al fin del período pagado (TRZ-50).
 */
export async function requireUserProfile(): Promise<UserProfile> {
  const user = await requireUser();

  const profile = await getUserProfile();
  if (!profile) {
    const request = await getAccessRequest(user.id);
    if (request) redirect("/access-status");
    redirect("/login?error=perfil-incompleto");
  }
  if (!canAccessDashboard(profile)) redirect("/access-status");
  const access = await getSubscriptionAccess();
  if (!access.available) throw new Error("No se pudo verificar el estado de la suscripción.");
  if (access.ended) redirect("/access-status");

  return profile;
}

/** Helper para mostrar/ocultar funcionalidad según el rol. */
export function hasRole(profile: UserProfile, ...roles: UserRole[]): boolean {
  return roles.includes(profile.role);
}
