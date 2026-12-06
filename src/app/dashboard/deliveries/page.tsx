import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AutoRefresh } from "@/components/ui/auto-refresh";
import { ArrowRight, CalendarClock } from "lucide-react";
import { EmptyState, OrderStatusBadge, PageHeader, ProgressRing, SectionHeader } from "@/components/ui/design-system";
import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { getAssignedDeliveries, getDeliveredToday } from "@/lib/deliveries/queries";
import type { AssignedDelivery } from "@/lib/deliveries/types";
import { formatOrderDate } from "@/lib/orders/display";

export const metadata: Metadata = { title: "Mis entregas | TrazFlow" };

export default async function DeliveriesPage() {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "driver_operator")) redirect("/dashboard");
  const [deliveries, deliveredToday] = await Promise.all([getAssignedDeliveries(profile.id), getDeliveredToday(profile.id)]);
  return <div className="app-page">
    {/* Cuando depósito confirma un despacho, la orden aparece sola, sin recargar. */}
    <AutoRefresh />
    <PageHeader title="Mis entregas" description="Órdenes en tránsito asignadas a tu usuario." />
    {deliveries.length === 0 ? <div className="surface"><EmptyState title="No tenés entregas pendientes" description="Cuando depósito confirme el despacho de una orden asignada a vos, aparecerá acá." /></div> :
      <div className="grid-cards">{deliveries.map((delivery) => <DeliveryCard key={delivery.id} delivery={delivery} />)}</div>}
    {deliveredToday.length > 0 && <section className="section-stack">
      <SectionHeader title="Entregadas hoy" description="Entregas que ya cerraste. Podés abrirlas para ver el detalle o agregar el remito firmado." />
      <div className="grid-cards">{deliveredToday.map((delivery) => <DeliveryCard key={delivery.id} delivery={delivery} />)}</div>
    </section>}
  </div>;
}

function DeliveryCard({ delivery }: { delivery: AssignedDelivery }) {
  const done = delivery.palletCount > 0 && delivery.processedCount === delivery.palletCount;
  return <Link href={`/dashboard/deliveries/${delivery.id}`} className="surface operation-card">
    <div className="flex items-start gap-3">
      <ProgressRing completed={delivery.processedCount} total={delivery.palletCount} label="pallets procesados" size={48} />
      <div className="min-w-0 flex-1">
        <p className="code text-sm font-semibold text-[var(--ink)]">{delivery.code}</p>
        <p className="body-strong mt-0.5 break-words text-[13.5px]">{delivery.recipientName}</p>
      </div>
      <OrderStatusBadge status={delivery.status} />
    </div>
    <p className="meta mt-2.5 flex items-center gap-1.5"><CalendarClock aria-hidden="true" className="size-3" />Despacho estimado: {formatOrderDate(delivery.estimatedDispatchDate)}</p>
    <div className="op-foot">
      <span>{delivery.processedCount} de {delivery.palletCount} pallets procesados</span>
      <span className="inline-flex items-center gap-1 font-semibold text-[var(--brand-ink)]">{done ? "Ver entrega" : "Abrir entrega"}<ArrowRight aria-hidden="true" className="size-3.5" /></span>
    </div>
  </Link>;
}
