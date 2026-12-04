"use server";

import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { palletCodeFormats, validPalletCode } from "./pallet-code-formats";

export async function resolvePalletScan(code: string): Promise<{ id: string; qrCode: string } | null> {
  await requireUserProfile();
  if (!validPalletCode(code)) return null;
  const db = await createClient();
  const { data, error } = await db.rpc("resolve_pallet_scan", { p_code: code });
  if (error) throw new Error("No se pudo consultar el código de pallet.");
  return data?.[0] ? { id: data[0].pallet_id, qrCode: data[0].qr_code } : null;
}

export async function readExternalPalletCode(palletId: string) {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "logistics_manager")) throw new Error("Sin permiso para consultar asociaciones.");
  const db = await createClient();
  const { data, error } = await db.from("pallet_scan_codes").select("code_value,symbology")
    .eq("company_id", profile.companyId).eq("pallet_id", palletId).eq("kind", "external").maybeSingle();
  if (error) throw new Error("No se pudo consultar la asociación.");
  return data;
}

export async function associateExternalPalletCode(palletId: string, code: string, format: string): Promise<string | null> {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "logistics_manager")) return "Solo logística puede asociar códigos.";
  if (!validPalletCode(code) || (format && format !== "OTHER" && !Object.hasOwn(palletCodeFormats, format))) {
    return "Ingresá un código válido y seleccioná su formato si lo conocés.";
  }
  const db = await createClient();
  const { error } = await db.rpc("associate_external_pallet_code", {
    p_pallet_id: palletId, p_code: code, p_symbology: format || null,
  });
  if (!error) return null;
  if (error.code === "23505") return "El código ya está en uso o el pallet ya tiene un código asociado.";
  if (error.code === "P0002") return "El pallet no está disponible.";
  return "No se pudo asociar el código.";
}
