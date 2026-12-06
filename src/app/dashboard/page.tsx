import { requireUserProfile, hasRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getExpirationAlerts } from "@/lib/pallets/queries";
import { getDistributorStockAlerts } from "@/lib/stock-alerts/queries";
import { EmptyState, OrderStatusBadge, PageHeader, ProgressRing, SectionHeader } from "@/components/ui/design-system";
import type { OrderStatus } from "@/lib/types";
import Link from "next/link";
import { formatOrderDate, orderDisplayCode } from "@/lib/orders/display";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { redirect } from "next/navigation";
import { LogisticsOverview } from "@/components/dashboard/logistics-overview";
import { CreatedOrderNotice } from "@/components/ui/feedback";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ created?: string }> }) {
  const { created } = await searchParams;
  const profile = await requireUserProfile();

  if (hasRole(profile, "driver_operator")) redirect("/dashboard/deliveries");

  if (hasRole(profile, "warehouse_operator")) {
    const supabase = await createClient();
    let query = supabase.from("dispatch_orders").select("id, status, source_system, external_id, estimated_dispatch_date, distributors ( name ), order_pallets ( validated_at )").order("created_at", { ascending: true });
    query = query.eq("company_id", profile.companyId).in("status", ["draft", "validating", "has_discrepancy"]);
    const { data: orders } = await query;

    const heading = "Confirmar despacho";
    const assignedOrders = (orders ?? []).filter((order) => (order.order_pallets ?? []).length > 0);
    return (
      <div className="app-page">
        {/* Las órdenes que logística arma aparecen solas. */}
        <AutoRefresh />
        <PageHeader title={heading} description="Elegí una orden para validar los pallets con la cámara o ingresando su código." />
        {assignedOrders.length > 0 ? (
          <section className="section-stack" aria-labelledby="warehouse-orders-title">
            <h2 id="warehouse-orders-title" className="sr-only">Órdenes para validar</h2>
            <div className="grid-cards">
              {assignedOrders.map((order) => {
                const distributor = Array.isArray(order.distributors) ? order.distributors[0] : order.distributors;
                const pallets = order.order_pallets ?? [];
                const validated = pallets.filter((pallet) => pallet.validated_at).length;
                return (
                  <Link
                    key={order.id}
                    href={`/dashboard/orders/${order.id}`}
                    className="surface operation-card"
                  >
                    <div className="flex items-start gap-3">
                      <ProgressRing completed={validated} total={pallets.length} label="pallets confirmados" />
                      <div className="min-w-0 flex-1">
                        <p className="code text-sm font-semibold text-[var(--ink)]">{orderDisplayCode({ id: order.id, sourceSystem: order.source_system, externalId: order.external_id })}</p>
                        <p className="mt-0.5 break-words text-[13px] text-[var(--ink-2)]">{distributor?.name ?? "Distribuidor sin nombre"}</p>
                      </div>
                      <OrderStatusBadge status={order.status as OrderStatus} />
                    </div>
                    <div className="op-foot">
                      <span>{pallets.length - validated} {pallets.length - validated === 1 ? "pendiente" : "pendientes"} de {pallets.length}</span>
                      {order.estimated_dispatch_date ? <span>Despacho {formatOrderDate(order.estimated_dispatch_date)}</span> : null}
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="surface"><EmptyState title="No hay órdenes pendientes" description="Cuando haya una orden lista para operar, aparecerá acá." /></div>
        )}
      </div>
    );
  }

  const alertData = hasRole(profile, "logistics_manager")
    ? await Promise.all([
        getExpirationAlerts(profile.companyId),
        getDistributorStockAlerts(profile.companyId),
      ])
    : null;

  if (alertData) {
    return (
      <div className="app-page">
        <PageHeader title="Centro de control" description="Priorizá los riesgos de stock y vencimiento, y continuá la operación desde un mismo lugar." />
        {created === "1" && <CreatedOrderNotice />}
        <LogisticsOverview expirationAlerts={alertData[0]} stockData={alertData[1]} />
      </div>
    );
  }

  return (
    <div className="app-page">
      <PageHeader title="Panel de control" description="Una vista general de las operaciones que requieren tu atención." />

      <section className="section-stack" aria-labelledby="quick-access-title">
        <SectionHeader id="quick-access-title" title="Accesos rápidos" description="Ingresá a las áreas principales de la operación logística." />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="surface group p-6 transition-colors hover:border-[var(--brand-border)]">
            <h3 className="text-lg font-semibold">Órdenes de despacho</h3>
            <p className="mt-2 text-sm text-[var(--ink-2)]">
              Gestioná, asociá pallets y confirmá los despachos de mercadería de forma rápida y ordenada.
            </p>
            <div className="mt-6">
              <Link href="/dashboard/orders" className="table-action">Ver órdenes →</Link>
            </div>
          </div>

          <div className="surface group p-6 transition-colors hover:border-[var(--brand-border)]">
            <h3 className="text-lg font-semibold">Seguimiento de pallets</h3>
            <p className="mt-2 text-sm text-[var(--ink-2)]">
              Buscá y escaneá pallets por su código QR para consultar todo su historial de movimientos.
            </p>
            <div className="mt-6">
              <Link href="/dashboard/traceability" className="table-action">Ir al seguimiento →</Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
