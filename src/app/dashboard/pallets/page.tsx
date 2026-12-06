import Link from "next/link";
import { PackagePlus } from "lucide-react";
import { ExternalPalletCodeForm } from "@/components/pallets/external-pallet-code-form";
import { ReturnPalletForm } from "@/components/pallets/return-pallet-form";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ErpSyncPanel } from "@/components/erp/erp-sync-panel";
import { NewPalletForm } from "@/components/pallets/new-pallet-form";
import { PalletTrackingPanel } from "@/components/traceability/pallet-tracking-panel";
import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { isErpEnabled } from "@/lib/erp-sync/enabled";
import { getErpStockOverview } from "@/lib/erp-stock/queries";
import { ErpStockTable } from "@/components/erp/erp-stock-table";
import { ErpStockEntryForm } from "@/components/erp/erp-stock-entry-form";
import { getExpirationThresholds } from "@/lib/expiration/queries";
import { getLatestErpSyncRun } from "@/lib/erp-sync/queries";
import { getCompanyLots, getCompanyPallets, getCompanyProducts } from "@/lib/pallets/queries";
import type { ProductBatch } from "@/lib/types";
import { getWarehouses } from "@/lib/warehouses/queries";
import { PageHeader } from "@/components/ui/design-system";
import { DismissibleNotice } from "@/components/ui/dismissible-notice";

export const metadata: Metadata = { title: "Pallets | TrazFlow" };

export default async function PalletsPage() {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "logistics_manager")) redirect("/dashboard");
  const erpEnabled = await isErpEnabled(profile.companyId);
  const [pallets, lots, products, lastRun, warehouses, erpLots, thresholds] = await Promise.all([
    getCompanyPallets(profile.companyId),
    getCompanyLots(),
    getCompanyProducts(profile.companyId),
    erpEnabled ? getLatestErpSyncRun(profile.companyId) : null,
    getWarehouses(profile.companyId),
    erpEnabled ? getErpStockOverview() : undefined,
    erpEnabled ? getExpirationThresholds() : null,
  ]);
  const existingBatches: ProductBatch[] = lots.map((lot) => ({ productSku: lot.productSku, batchNumber: lot.batchNumber }));

  // Con ERP (TRZ-100), los pallets físicos se arman contra el saldo de un lote del ERP; sin ERP, todo sigue como antes.
  return <div className="app-page">
    <PageHeader title="Pallets"
      description={erpEnabled ? "Armá los pallets físicos contra los lotes del ERP y seguí su estado." : "Consultá, registrá y realizá el seguimiento de tus pallets."}
      action={<div className="flex flex-wrap gap-2"><ExternalPalletCodeForm pallets={pallets.map(({ id, qrCode, productName }) => ({ id, qrCode, productName }))} /><ReturnPalletForm /><Link href="/dashboard/pallets/armar" className="button-secondary"><PackagePlus aria-hidden="true" />Armar pallet mixto</Link><NewPalletForm existingBatches={existingBatches} existingProducts={products} erpLots={erpLots} warehouses={warehouses} /></div>} />
    {erpEnabled ? <>
      <ErpSyncPanel lastRun={lastRun} warehouses={warehouses} />
      <DismissibleNotice label="Cerrar aviso sobre pallets del ERP">
        El ERP informa cuánto hay de cada lote; los pallets los armás acá con su cantidad real, sin superar ese saldo. Los marcados &quot;Heredado de saldo ERP&quot; son de antes y no se editan.
      </DismissibleNotice>
    </> : null}
    {erpEnabled && erpLots ? <ErpStockTable rows={erpLots} expiringDays={thresholds?.criticalDays ?? 30} /> : null}
    {erpEnabled && erpLots ? <ErpStockEntryForm rows={erpLots} /> : null}
    <PalletTrackingPanel pallets={pallets} existingBatches={existingBatches} existingProducts={products} erpManaged={erpEnabled} />
  </div>;
}
