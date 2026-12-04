"use server";

import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { readLocationPages } from "@/lib/locations/pagination";
import { createClient } from "@/lib/supabase/server";
import type { Pallet } from "@/lib/types";

export type InventorySession = { id: string; warehouse_code: string; location_id: string | null; started_by: string; started_at: string; captured_at: string; closed_at: string | null; closed_by: string | null; started_by_name?: string; closed_by_name?: string };
export type InventoryItem = { pallet_id: string; expected: boolean; snapshot: Pallet; scanned_snapshot: Pallet | null; scanned_at: string | null; scanned_by: string | null; final_classification: "matched" | "pending" | "different" | null; final_review: boolean | null };

async function context() {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "warehouse_operator", "logistics_manager")) throw new Error("Sin permiso para realizar inventarios.");
  return { profile, db: await createClient() };
}
export async function listInventorySessions(): Promise<InventorySession[]> {
  const { profile, db } = await context();
  const sessions = await readLocationPages<InventorySession>((from, to) => db.from("inventory_count_sessions")
    .select("id,warehouse_code,location_id,started_by,started_at,captured_at,closed_at,closed_by")
    .eq("company_id", profile.companyId).order("started_at", { ascending: false }).order("id").range(from, to), "No se pudieron consultar los inventarios.");
  const names = new Map<string, string>();
  const ids = [...new Set(sessions.flatMap(session => [session.started_by, session.closed_by].filter((id): id is string => Boolean(id))))];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const result = await db.from("users").select("id,name").eq("company_id", profile.companyId).in("id", ids.slice(offset, offset + 100));
    if (result.error) throw new Error("No se pudieron consultar los responsables.");
    for (const user of result.data ?? []) names.set(user.id, user.name);
  }
  return sessions.map(session => ({ ...session, started_by_name: names.get(session.started_by), closed_by_name: session.closed_by ? names.get(session.closed_by) : undefined }));
}
export async function getInventorySession(id: string): Promise<{ session: InventorySession; items: InventoryItem[] }> {
  const { profile, db } = await context();
  const result = await db.from("inventory_count_sessions").select("id,warehouse_code,location_id,started_by,started_at,captured_at,closed_at,closed_by").eq("company_id", profile.companyId).eq("id", id).maybeSingle();
  if (result.error || !result.data) throw new Error("El inventario no existe o no está disponible.");
  const items = await readLocationPages<InventoryItem>((from, to) => db.from("inventory_count_items")
    .select("pallet_id,expected,snapshot,scanned_snapshot,scanned_at,scanned_by,final_classification,final_review")
    .eq("session_id", id).order("pallet_id").range(from, to), "No se pudieron consultar los pallets del inventario.");
  const session = result.data as InventorySession;
  const people = await db.from("users").select("id,name").eq("company_id", profile.companyId).in("id", [session.started_by, ...(session.closed_by ? [session.closed_by] : [])]);
  if (people.error) throw new Error("No se pudieron consultar los responsables.");
  const names = new Map((people.data ?? []).map(user => [user.id, user.name]));
  return { session: { ...session, started_by_name: names.get(session.started_by), closed_by_name: session.closed_by ? names.get(session.closed_by) : undefined }, items };
}
export async function startInventorySession(warehouse: string, location: string): Promise<string> {
  const { db } = await context();
  const result = await db.rpc("inventory_count_start", { p_warehouse: warehouse, p_location: location || null });
  if (result.error || typeof result.data !== "string") throw new Error("No se pudo iniciar el inventario.");
  return result.data;
}
export async function scanInventorySession(id: string, code: string): Promise<{ outcome: string; palletId: string | null }> {
  const { db } = await context();
  const result = await db.rpc("inventory_count_scan_result", { p_session: id, p_code: code });
  const row = result.data?.[0];
  if (result.error || !row) throw new Error("No se pudo guardar el escaneo. Intentá nuevamente.");
  return { outcome: row.outcome, palletId: row.scanned_pallet_id };
}
export async function closeInventorySession(id: string): Promise<void> {
  const { db } = await context();
  const result = await db.rpc("inventory_count_close", { p_session: id });
  if (result.error || !["closed", "already_closed"].includes(result.data)) throw new Error("No se pudo cerrar el inventario.");
}
