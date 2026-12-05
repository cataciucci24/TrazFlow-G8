import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AutoRefresh } from "@/components/ui/auto-refresh";
import { EmptyState, OperationCard, OperationProgress, OrderStatusBadge, PageHeader, SectionHeader } from "@/components/ui/design-system";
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
      <div className="grid gap-4 lg:grid-cols-2">{deliveries.map((delivery) => <DeliveryCard key={delivery.id} delivery={delivery} />)}</div>}
    {deliveredToday.length > 0 && <section className="section-stack">
      <SectionHeader title="Entregadas hoy" description="Entregas que ya cerraste. Podés abrirlas para ver el detalle o agregar el remito firmado." />
      <div className="grid gap-4 lg:grid-cols-2">{deliveredToday.map((delivery) => <DeliveryCard key={delivery.id} delivery={delivery} />)}</div>
    </section>}
  </div>;
}

function DeliveryCard({ delivery }: { delivery: AssignedDelivery }) {
  return <Link href={`/dashboard/deliveries/${delivery.id}`} className="surface operation-card">
    <OperationCard code={delivery.code} title={delivery.recipientName} status={<OrderStatusBadge status={delivery.status} />}>
      <OperationProgress completed={delivery.processedCount} total={delivery.palletCount} label="pallets procesados" />
    </OperationCard>
    <p className="mt-1 text-xs text-stone-500">Despacho estimado: {formatOrderDate(delivery.estimatedDispatchDate)}</p>
  </Link>;
}
