import { redirect } from "next/navigation";
import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { getLocations } from "@/lib/locations/queries";
import { readLocationPages } from "@/lib/locations/pagination";
import { createClient } from "@/lib/supabase/server";
import { InventoryCountPanel } from "@/components/inventory-count/inventory-count-panel";
import { PageHeader } from "@/components/ui/design-system";

export const metadata = { title: "Conteo de inventario | TrazFlow" };
export default async function InventoryCountPage() {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "warehouse_operator", "logistics_manager")) redirect("/dashboard");
  const db = await createClient();
  const [locations, warehouses] = await Promise.all([
    getLocations(),
    readLocationPages<{ code: string; name: string; active: boolean }>((from, to) => db.from("warehouses").select("code, name, active").eq("company_id", profile.companyId).order("code").range(from, to), "No se pudieron consultar los depósitos."),
  ]);
  return <div className="app-page"><PageHeader title="Conteo de inventario" description="Compará los pallets registrados con los encontrados en el depósito." /><InventoryCountPanel warehouses={warehouses} locations={locations} /></div>;
}
