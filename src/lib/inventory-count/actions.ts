"use server";

import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readLocationPages } from "@/lib/locations/pagination";
import { attachPalletContents } from "@/lib/pallets/contents";
import { mapPalletRow, PALLET_SELECT, type RawPalletRow } from "@/lib/pallets/mapping";
import type { Pallet } from "@/lib/types";
import { PHYSICAL_EVENTS, type CurrentPallet, type InventoryReview } from "./history";

async function authorizedScope(warehouse: string, location: string) {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "warehouse_operator", "logistics_manager")) throw new Error("Sin permiso para realizar inventarios.");
  if (!warehouse || warehouse.length > 40 || (location && !/^[0-9a-f-]{36}$/i.test(location))) throw new Error("Seleccioná un alcance válido.");
  const db = await createClient();
  const selected = await db.from("warehouses").select("code").eq("company_id", profile.companyId).eq("code", warehouse).maybeSingle();
  if (selected.error || !selected.data) throw new Error("El depósito no está disponible para tu empresa.");
  if (location) {
    const selectedLocation = await db.from("warehouse_locations").select("id").eq("company_id", profile.companyId).eq("warehouse_code", warehouse).eq("id", location).maybeSingle();
    if (selectedLocation.error || !selectedLocation.data) throw new Error("La ubicación no pertenece al depósito seleccionado.");
  }
  return { db, companyId: profile.companyId };
}

/** Foto de lectura del alcance; no modifica pallets ni registra movimientos. */
export async function loadInventoryCount(warehouse: string, location: string): Promise<{ pallets: Pallet[]; startedAt: string; finishedAt: string }> {
  const { db, companyId } = await authorizedScope(warehouse, location);
  const startedAt = new Date().toISOString();
  const rows = await readLocationPages<RawPalletRow>((from, to) => {
    let query = db.from("pallets").select(PALLET_SELECT).eq("company_id", companyId).eq("warehouse_code", warehouse).in("status", ["in_warehouse", "assigned"]);
    if (location) query = query.eq("current_location_id", location);
    return query.order("qr_code").order("id").range(from, to);
  }, "No se pudieron consultar los pallets esperados.");
  const pallets = (await attachPalletContents(db, rows)).map(mapPalletRow);
  return { pallets, startedAt, finishedAt: new Date().toISOString() };
}

/** Resuelve cada código con la identidad y RLS vigentes, nunca con datos del cliente. */
export async function resolveInventoryScan(code: string, warehouse: string, location: string): Promise<{ pallet: Pallet | null; error: string | null }> {
  const value = typeof code === "string" ? code.trim() : "";
  if (!value || value.length > 512) return { pallet: null, error: "Ingresá un código válido." };
  const { db, companyId } = await authorizedScope(warehouse, location);
  const identity = await db.rpc("resolve_pallet_scan", { p_code: code });
  const unknown = { pallet: null, error: "El pallet no existe o no está disponible para tu empresa." };
  if (identity.error) return { pallet: null, error: "No se pudo consultar el pallet. Intentá nuevamente." };
  const id: string | undefined = identity.data?.[0]?.pallet_id;
  if (!id) return unknown;
  const result = await db.from("pallets").select(PALLET_SELECT).eq("company_id", companyId).eq("id", id).maybeSingle();
  if (result.error) return { pallet: null, error: "No se pudo consultar el pallet. Intentá nuevamente." };
  if (!result.data) return unknown;
  const row = result.data as unknown as RawPalletRow;
  if (row.warehouse_code !== warehouse) return { pallet: null, error: "El pallet pertenece a otro depósito o no tiene depósito asignado." };
  if (row.status !== "in_warehouse" && row.status !== "assigned") return { pallet: null, error: "El pallet no figura actualmente en depósito." };
  const [pallet] = await attachPalletContents(db, [row]);
  return { pallet: mapPalletRow(pallet), error: null };
}

/** Lectura agrupada por empresa; los eventos sin datos completos nunca implican ausencia de movimiento. */
export async function reviewInventoryChanges(warehouse: string, location: string, startedAt: string, ids: string[]): Promise<InventoryReview> {
  const { db, companyId } = await authorizedScope(warehouse, location);
  if (!Array.isArray(ids) || ids.length > 10000 || ids.some(id => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) || typeof startedAt !== "string" || !Number.isFinite(Date.parse(startedAt)) || Date.parse(startedAt) > Date.now() + 60000) throw new Error("Revisión inválida.");
  const unique = [...new Set(ids)];
  const moved = new Set<string>();
  const current: CurrentPallet[] = [];
  try {
    for (let offset = 0; offset < unique.length; offset += 100) {
      const batch = unique.slice(offset, offset + 100);
      const currentRows = await readLocationPages<CurrentPallet>((from, to) => db.from("pallets").select("id,status,warehouse_code,current_location_id").eq("company_id", companyId).in("id", batch).order("id").range(from, to), "No se pudo consultar el estado actual.");
      current.push(...currentRows);
      const ownIds = currentRows.map(row => row.id);
      if (!ownIds.length) continue;
      const events = await readLocationPages<{ pallet_id: string }>((from, to) => db.from("traceability_events").select("pallet_id").eq("company_id", companyId).in("pallet_id", ownIds).in("event_type", [...PHYSICAL_EVENTS]).gte("created_at", startedAt).order("created_at").order("id").range(from, to), "No se pudo consultar la trazabilidad.");
      const movements = await readLocationPages<{ pallet_id: string }>((from, to) => db.from("movements").select("pallet_id,pallets!inner(company_id)").eq("pallets.company_id", companyId).in("pallet_id", ownIds).gte("created_at", startedAt).order("created_at").order("id").range(from, to), "No se pudieron consultar movimientos.");
      for (const row of [...events, ...movements]) moved.add(row.pallet_id);
    }
    return { available: true, movedIds: [...moved], current };
  } catch { return { available: false, movedIds: [], current: [] }; }
}
