import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";

import { LotTraceability } from "@/components/traceability/lot-traceability";
import { PalletTraceability } from "@/components/traceability/pallet-traceability";
import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { getLotTraceability, getPalletsTimeline, getPalletTraceability } from "@/lib/traceability/queries";
import { EmptyState, InlineAlert, PageHeader } from "@/components/ui/design-system";

export const metadata: Metadata = { title: "Trazabilidad | TrazFlow" };

type TraceabilitySearchParams = { qr?: string; status?: string; view?: string; lote?: string };

export default async function TraceabilityPage({ searchParams }: { searchParams: Promise<TraceabilitySearchParams> }) {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "logistics_manager", "warehouse_operator")) redirect("/dashboard");

  const params = await searchParams;
  const isLots = params.view === "lotes";
  const query = isLots ? params.lote?.trim() : params.qr;
  if (!query?.trim()) {
    const status = !isLots && params.status ? `?status=${encodeURIComponent(params.status)}` : "";
    redirect(profile.role === "warehouse_operator" ? "/dashboard/locations" : isLots ? "/dashboard/lots" : `/dashboard/pallets${status}`);
  }

  const isTooLong = query.length > 512;
  if (isLots) {
    if (!hasRole(profile, "logistics_manager")) redirect("/dashboard/locations");
    const lots = isTooLong ? null : await getLotTraceability(query);
    // TRZ-58: una línea de tiempo por lote, con los eventos de todos sus pallets.
    const timelines = Object.fromEntries(await Promise.all((lots ?? []).map(async (lot) =>
      [lot.batchId, await getPalletsTimeline(lot.pallets.map(({ pallet }) => pallet.id), profile.companyId)] as const)));
    return <TraceabilityLayout backHref="/dashboard/lots" backLabel="Lotes" title="lote">{isTooLong ? <TooLongMessage /> : !lots || lots.length === 0 ? <NotFoundMessage entity="lote" /> : <LotTraceability lots={lots} timelines={timelines} />}</TraceabilityLayout>;
  }

  const pallet = isTooLong ? null : await getPalletTraceability(query, profile.companyId);
  const timeline = pallet ? await getPalletsTimeline([pallet.pallet.id], profile.companyId) : [];
  return <TraceabilityLayout backHref={profile.role === "warehouse_operator" ? "/dashboard/locations" : "/dashboard/pallets"} backLabel={profile.role === "warehouse_operator" ? "Ubicaciones" : "Pallets"} title="pallet">{isTooLong ? <TooLongMessage /> : !pallet ? <NotFoundMessage entity="pallet" /> : <PalletTraceability traceability={pallet} timeline={timeline} canPrint={profile.role === "logistics_manager"} />}</TraceabilityLayout>;
}

function TraceabilityLayout({ backHref, backLabel, title, children }: { backHref: string; backLabel: string; title: string; children: React.ReactNode }) {
  return <div className="app-page"><PageHeader title={`Trazabilidad de ${title}`} description="Consultá todo el recorrido registrado." action={<Link href={backHref} className="no-print button-secondary"><ArrowLeft aria-hidden="true" />Volver a {backLabel}</Link>} />{children}</div>;
}

function TooLongMessage() {
  return <InlineAlert variant="danger">El código de búsqueda no puede superar los 512 caracteres.</InlineAlert>;
}

function NotFoundMessage({ entity }: { entity: string }) {
  return <div className="surface"><EmptyState title={`No se encontró el ${entity}`} description="Revisá el código consultado o volvé al listado para seleccionar otro registro." /></div>;
}
