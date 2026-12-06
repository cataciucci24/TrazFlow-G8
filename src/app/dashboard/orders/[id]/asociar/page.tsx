import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound, redirect } from "next/navigation";

import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { getDispatchOrderDetail, getOrderLinesComparison } from "@/lib/orders/queries";
import { orderDisplayCode } from "@/lib/orders/display";
import { differenceWarning } from "@/lib/orders/lines";
import { isErpEnabled } from "@/lib/erp-sync/enabled";
import { getAvailablePallets, getCompanyLots, getPalletsForOrder } from "@/lib/pallets/queries";
import { getBatchPickingPolicy, getErpStockOverview } from "@/lib/erp-stock/queries";
import { sortPalletsForPicking } from "@/lib/pallets/picking";
import { getOrderPalletValidations } from "@/lib/pallet-validation/queries";
import { getWarehouses } from "@/lib/warehouses/queries";
import { formatPalletLocation } from "@/lib/locations/format";
import type { Pallet } from "@/lib/types";
import { AssociatePalletsForm } from "@/components/orders/associate-pallets-form";
import { DissociatePalletButton } from "@/components/orders/dissociate-pallet-button";
import { NewPalletButton } from "@/components/orders/new-pallet-button";
import { EmptyState, OrderStatusBadge, PageHeader, Panel, PalletStatusBadge } from "@/components/ui/design-system";

export const metadata: Metadata = {
  title: "Asociar pallets | TrazFlow",
};

const FORMAT = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

function coversProduct(pallet: Pallet, productId: string, productSku: string) {
  return pallet.contents?.length ? pallet.contents.some((item) => item.productId === productId) : pallet.productSku === productSku;
}

/**
 * Armar la orden con el pedido a la vista (rediseño): a la izquierda las líneas del ERP, a la derecha los pallets que
 * las cubren. Elegir una línea filtra los disponibles; "En la orden" muestra lo ya asociado y permite desasociar.
 * Línea y vista viven en la URL (`?linea=`, `?ver=`), así funcionan sin JS y se pueden compartir.
 */
export default async function AssociateOrderPalletsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ linea?: string; ver?: string }>;
}) {
  const profile = await requireUserProfile();
  const { id } = await params;
  if (hasRole(profile, "driver_operator")) redirect(`/dashboard/deliveries/${id}`);
  if (!hasRole(profile, "logistics_manager")) redirect(hasRole(profile, "warehouse_operator") ? `/dashboard/orders/${id}` : "/dashboard");

  const order = await getDispatchOrderDetail(id);
  if (!order) notFound();
  // Solo una orden pendiente admite pallets; si no, el detalle explica por qué.
  if (order.status !== "draft") redirect(`/dashboard/orders/${id}?tab=pallets`);

  const { linea, ver } = await searchParams;
  const view = ver === "orden" ? "orden" : "disponibles";
  const orderCode = orderDisplayCode({ id: order.id, sourceSystem: order.origin?.sourceSystem, externalId: order.origin?.externalId });
  const erpEnabled = await isErpEnabled(profile.companyId);
  const showLines = order.origin?.sourceSystem === "erp" && erpEnabled;

  const [associated, available, validations, linesComparison, pickingPolicy, lots, warehouses, erpLots] = await Promise.all([
    getPalletsForOrder(id),
    getAvailablePallets(profile.companyId),
    getOrderPalletValidations(id),
    showLines ? getOrderLinesComparison(id) : Promise.resolve(null),
    erpEnabled ? getBatchPickingPolicy(profile.companyId) : Promise.resolve(null),
    getCompanyLots(),
    getWarehouses(profile.companyId),
    erpEnabled ? getErpStockOverview() : Promise.resolve(undefined),
  ]);

  const lines = linesComparison?.hasLines ? linesComparison.rows : [];
  const line = lines.find((row) => row.productId === linea) ?? null;
  const sorted = pickingPolicy ? sortPalletsForPicking(available, pickingPolicy) : available;
  const pool = line ? sorted.filter((pallet) => coversProduct(pallet, line.productId, line.productSku)) : sorted;
  const validatedIds = new Set(validations.filter((pallet) => pallet.validatedAt).map((pallet) => pallet.id));
  const complete = lines.filter((row) => row.difference === 0).length;

  const base = `/dashboard/orders/${id}/asociar`;
  const href = (next: { linea?: string | null; ver?: string }) => {
    const query = new URLSearchParams();
    const nextLine = next.linea === undefined ? line?.productId : next.linea;
    const nextView = next.ver ?? view;
    if (nextLine) query.set("linea", nextLine);
    if (nextView === "orden") query.set("ver", "orden");
    const text = query.toString();
    return text ? `${base}?${text}` : base;
  };
  const newPallet = (label?: string, variant?: "primary" | "secondary") =>
    <NewPalletButton lots={lots} warehouses={warehouses} erpLots={erpLots} label={label} variant={variant} />;

  return (
    <div className="app-page">
      <PageHeader
        title="Asociar pallets"
        description={`${orderCode} · ${order.distributorName} · ${associated.length} ${associated.length === 1 ? "pallet asociado" : "pallets asociados"}${lines.length ? ` · ${complete} de ${lines.length} productos completos` : ""}`}
        status={<OrderStatusBadge status={order.status} />}
        action={<>
          <Link href={`/dashboard/orders/${id}?tab=pallets`} className="button-secondary"><ArrowLeft aria-hidden="true" />Volver a la orden</Link>
          {newPallet()}
        </>}
      />

      <div className={lines.length ? "assoc-grid" : "grid gap-4"}>
        {lines.length ? (
          <Panel title="Pedido del ERP" description="Elegí una línea para ver los pallets que la cubren." flush
            aside={<span className="meta">{lines.length} {lines.length === 1 ? "línea" : "líneas"}</span>}
            footer={<>
              <span>{complete} de {lines.length} {lines.length === 1 ? "producto coincide" : "productos coinciden"} · {associated.length} {associated.length === 1 ? "pallet" : "pallets"}</span>
              {line ? <Link href={href({ linea: null })} className="button-ghost button-sm">Ver todos los productos</Link> : null}
            </>}>
            <ul className="list order-lines order-lines-pick" aria-label="Líneas del pedido">
              {lines.map((row) => {
                const warning = differenceWarning(row);
                const ratio = row.requested > 0 ? Math.min(1, row.built / row.requested) : row.built > 0 ? 1 : 0;
                const active = row.productId === line?.productId;
                return (
                  <li key={row.productId}>
                    <Link href={href({ linea: active ? null : row.productId, ver: "disponibles" })} scroll={false}
                      className="line-row line-row-link" aria-current={active ? "true" : undefined}>
                      <span className="min-w-0">
                        <span className="line-name block">{row.productName}</span>
                        <span className="line-meta block">SKU <span className="code">{row.productSku}</span></span>
                      </span>
                      <span className="line-nums">
                        {FORMAT.format(row.built)} / {FORMAT.format(row.requested)} {row.unitOfMeasure}
                        <small className={warning ? "line-nums-warning" : undefined}>{warning ?? "completo"}</small>
                      </span>
                      <span className="line-bar" aria-hidden="true"><span className="track"><i style={{ width: `${ratio * 100}%` }} /></span></span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
        ) : null}

        <Panel
          title={view === "orden" ? "Pallets de la orden" : line ? `Pallets para ${line.productName}` : "Pallets disponibles"}
          description={view === "orden" ? "Ya vinculados a esta orden." : "En depósito y sin orden asignada."}
          aside={
            <nav className="seg" aria-label="Qué pallets ver">
              <Link href={href({ ver: "disponibles" })} scroll={false} className="seg-item" aria-current={view === "disponibles" ? "page" : undefined}>
                Disponibles <span className="seg-count">{pool.length}</span>
              </Link>
              <Link href={href({ ver: "orden" })} scroll={false} className="seg-item" aria-current={view === "orden" ? "page" : undefined}>
                En la orden <span className="seg-count">{associated.length}</span>
              </Link>
            </nav>
          }
          flush>
          {view === "disponibles" ? (
            <AssociatePalletsForm key={line?.productId ?? "todos"} orderId={id} pallets={pool} pickingPolicy={pickingPolicy}
              emptyTitle={line ? "No hay pallets sueltos de este producto" : "Sin pallets disponibles"}
              emptyDescription={line ? "Armá un pallet nuevo con este producto y aparece acá." : "No hay pallets en depósito disponibles para incorporar a esta orden."}
              emptyAction={newPallet("Armar pallet", "secondary")} />
          ) : associated.length === 0 ? (
            <EmptyState title="La orden todavía no tiene pallets" description="Asociá pallets desde la lista de disponibles."
              action={<Link href={href({ ver: "disponibles" })} className="button-secondary">Ver disponibles</Link>} />
          ) : (
            <ul className="pick-list pick-list-static" aria-label="Pallets asociados a la orden">
              {associated.map((pallet) => (
                <li key={pallet.id} className="pick-item">
                  <span className="min-w-0 flex-1">
                    <span className="code block text-xs font-semibold text-[var(--ink)]">{pallet.qrCode}</span>
                    <span className="line-meta block">{pallet.productName} ({pallet.productSku}) · lote {pallet.batchNumber}</span>
                    <span className={`line-meta code block break-all ${pallet.location ? "" : "ink-3"}`}>
                      <span className="sr-only">Ubicación: </span>{formatPalletLocation(pallet.location)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-2">
                    <PalletStatusBadge status={pallet.status} />
                    <DissociatePalletButton orderId={id} palletId={pallet.id} qrCode={pallet.qrCode} disabled={validatedIds.has(pallet.id)} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
