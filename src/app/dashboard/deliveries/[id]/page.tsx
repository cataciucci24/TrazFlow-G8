import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { DeliveryPanel } from "@/components/deliveries/delivery-panel";
import { DeliveryReceiptUpload } from "@/components/deliveries/delivery-receipt-upload";
import { ArrowLeft, FileText } from "lucide-react";
import { OrderStatusBadge, PageHeader } from "@/components/ui/design-system";
import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { getOrderDeliveryPallets, getOrderDeliveryReceipts } from "@/lib/deliveries/queries";
import { canAttachDeliveryReceipt } from "@/lib/deliveries/receipts";
import { getDispatchOrderDetail } from "@/lib/orders/queries";
import { orderDisplayCode } from "@/lib/orders/display";
import { OrderProgress } from "@/components/orders/order-progress";

export const metadata: Metadata = { title: "Detalle de entrega | TrazFlow" };

export default async function DeliveryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requireUserProfile();
  if (!hasRole(profile, "driver_operator")) redirect("/dashboard");
  const { id } = await params;
  const [order, pallets, receipts] = await Promise.all([
    getDispatchOrderDetail(id), getOrderDeliveryPallets(id), getOrderDeliveryReceipts(id),
  ]);
  if (!order || order.driverId !== profile.id) notFound();
  const orderCode = orderDisplayCode({ id: order.id, sourceSystem: order.origin?.sourceSystem, externalId: order.origin?.externalId });
  return <div className="app-page">
    <PageHeader title={`Entrega · ${orderCode}`} description={`Destinatario: ${order.distributorName}`} status={<OrderStatusBadge status={order.status} />}
      action={<><Link href="/dashboard/deliveries" className="button-secondary"><ArrowLeft aria-hidden="true" />Volver</Link><Link href={`/dashboard/orders/${order.id}/remito`} className="button-secondary"><FileText aria-hidden="true" />Ver remito</Link></>} />
    <OrderProgress status={order.status} />
    <div className="space-y-5">
      <DeliveryPanel orderId={order.id} orderCode={orderCode} status={order.status} pallets={pallets} canDeliver={order.status === "confirmed"} />
      <DeliveryReceiptUpload orderId={order.id} companyId={profile.companyId} receipts={receipts}
        canAttach={canAttachDeliveryReceipt(order.status)} />
    </div>
  </div>;
}
