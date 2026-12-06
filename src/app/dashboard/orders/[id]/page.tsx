import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, PackagePlus, Printer } from "lucide-react";
import { notFound, redirect } from "next/navigation";

import { hasRole, requireUserProfile } from "@/lib/auth/session";
import { getDispatchOrderDetail, getOrderLinesComparison } from "@/lib/orders/queries";
import { isErpEnabled } from "@/lib/erp-sync/enabled";
import { mismatchSummary } from "@/lib/orders/lines";
import { getPalletsForOrder } from "@/lib/pallets/queries";
import { formatPalletLocation } from "@/lib/locations/format";
import { ORDER_STATUS_LABELS } from "@/lib/orders/labels";
import { formatOrderDate, orderDisplayCode } from "@/lib/orders/display";
import { OrderProgress } from "@/components/orders/order-progress";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { ConfirmDispatchButton } from "@/components/orders/confirm-dispatch-button";
import { DissociatePalletButton } from "@/components/orders/dissociate-pallet-button";
import { PalletValidationPanel } from "@/components/pallet-validation/pallet-validation-panel";
import { DriverAssignmentForm } from "@/components/orders/driver-assignment-form";
import {
  getOrderDispatchDiscrepancies,
  getOrderPalletValidations,
} from "@/lib/pallet-validation/queries";
import { getOrderScanHistory } from "@/lib/scans/queries";
import { getOrderNotifications } from "@/lib/order-notifications/queries";
import { getWarehouseLayouts } from "@/lib/warehouses/queries";
import { OrderOrigin } from "@/components/orders/order-origin";
import { DismissibleNotice } from "@/components/ui/dismissible-notice";
import { OrderLinesPanel } from "@/components/orders/order-lines-panel";
import { OrderNotificationsColumns } from "@/components/orders/order-notifications-columns";
import { isDispatched } from "@/lib/dispatch-notes/types";
import { MAX_LABELS } from "@/lib/orders/row-actions";
import { differenceWarning } from "@/lib/orders/lines";
import {
  OrderStatusBadge, EmptyState, Facts, InlineAlert, PageHeader, Panel, PalletStatusBadge, SectionHeader, TabNav, TableShell,
} from "@/components/ui/design-system";

export const metadata: Metadata = {
  title: "Detalle de orden | TrazFlow",
};

export default async function DispatchOrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ driver?: string; tab?: string }>;
}) {
  const profile = await requireUserProfile();

  const isLogisticsManager = hasRole(profile, "logistics_manager");
  const isWarehouseOperator = hasRole(profile, "warehouse_operator");
  const isDriverOperator = hasRole(profile, "driver_operator");

  if (isDriverOperator) {
    const { id } = await params;
    redirect(`/dashboard/deliveries/${id}`);
  }
  if (!isLogisticsManager && !isWarehouseOperator) {
    redirect("/dashboard");
  }

  const { id } = await params;
  const order = await getDispatchOrderDetail(id);
  const { driver: driverResult, tab: requestedTab } = await searchParams;

  if (!order) notFound();
  const orderCode = orderDisplayCode({ id: order.id, sourceSystem: order.origin?.sourceSystem, externalId: order.origin?.externalId });

  const canAssociate = isLogisticsManager && order.status === "draft";
  // Logística también las lee: el detalle muestra cuántos pallets se validaron.
  const needsPalletValidations = isWarehouseOperator || isLogisticsManager;

  const canSeeNotifications = isLogisticsManager || isWarehouseOperator;
  // TRZ-100: pedido vs. armado, solo para órdenes del ERP y con la integración activa.
  const showLines = order.origin?.sourceSystem === "erp" && (await isErpEnabled(profile.companyId));


  const [
    associatedPallets,
    palletValidations,
    dispatchDiscrepancies,
    dispatchScanHistory,
    orderNotifications,
    linesComparison,
    warehouseLayouts,
  ] = await Promise.all([
    getPalletsForOrder(id),
    needsPalletValidations ? getOrderPalletValidations(id) : Promise.resolve([]),
    isWarehouseOperator
      ? getOrderDispatchDiscrepancies(id)
      : Promise.resolve([]),
    isWarehouseOperator ? getOrderScanHistory(id, "dispatch") : Promise.resolve([]),
    canSeeNotifications ? getOrderNotifications(id) : Promise.resolve([]),
    showLines ? getOrderLinesComparison(id) : Promise.resolve(null),
    isWarehouseOperator ? getWarehouseLayouts(profile.companyId) : Promise.resolve({}),
  ]);

  const validatedAtByPalletId = new Map(
    palletValidations.map((pallet) => [pallet.id, pallet.validatedAt]),
  );

  const missingPalletsCount = palletValidations.filter(
    (pallet) => !pallet.validatedAt,
  ).length;
  // TRZ-100: si ya se sabe que no coincide, el botón se deshabilita (la base lo rechaza igual).
  const quantityMismatch = linesComparison?.hasLines ? mismatchSummary(linesComparison.rows) : null;
  const canConfirm =
    isWarehouseOperator &&
    order.status === "draft" &&
    palletValidations.length > 0;

  if (isWarehouseOperator) {
    return (
      <div className="app-page">
        <PageHeader title="Confirmar despacho"
          description={`${orderCode} · ${order.distributorName} · despacho ${formatOrderDate(order.estimatedDispatchDate)}. Validá los pallets antes de confirmar la salida.`}
          status={<OrderStatusBadge status={order.status} />}
          action={<Link href="/dashboard" className="button-secondary"><ArrowLeft aria-hidden="true" />Volver</Link>} />
        <OrderProgress status={order.status} />
        <PalletValidationPanel
          orderId={order.id}
          orderCode={orderCode}
          layouts={warehouseLayouts}
          pallets={palletValidations}
          dispatchDiscrepancies={dispatchDiscrepancies}
          initialScanHistory={dispatchScanHistory}
        />
        {linesComparison ? <OrderLinesPanel {...linesComparison} palletCount={palletValidations.length} /> : null}
        {canConfirm && <ConfirmDispatchButton orderId={order.id} orderCode={orderCode} missingPalletsCount={missingPalletsCount} quantityMismatch={quantityMismatch} />}
        <section className="section-stack" aria-labelledby="warehouse-notifications-title">
          <h2 id="warehouse-notifications-title" className="section-title">Notificaciones</h2>
          <OrderNotificationsColumns notifications={orderNotifications} />
        </section>
      </div>
    );
  }

  // Rediseño: pestañas por URL. Una orden del ERP abre en "Pedido" (como el prototipo); una manual, en "Pallets".
  const tabs = [...(linesComparison ? ["pedido"] : []), "pallets", "notificaciones"] as const;
  type Tab = (typeof tabs)[number];
  const tab: Tab = (tabs as readonly string[]).includes(requestedTab ?? "") ? requestedTab as Tab : tabs[0];
  const tabHref = (value: string) => `/dashboard/orders/${order.id}?tab=${value}`;
  const validatedCount = palletValidations.filter((pallet) => pallet.validatedAt).length;
  const printableIds = [...new Set(associatedPallets.map((pallet) => pallet.id))].slice(0, MAX_LABELS);
  const printHref = printableIds.length ? `/dashboard/pallets/print?ids=${printableIds.join(",")}` : null;
  const mismatchedLines = linesComparison?.hasLines ? linesComparison.rows.filter((row) => row.difference !== 0) : [];

  return (
    <div className="app-page">
      <AutoRefresh />
      <PageHeader
        title="Detalle de orden"
        description={`Código ${orderCode} · ${order.distributorName} · despacho ${formatOrderDate(order.estimatedDispatchDate)}`}
        status={<OrderStatusBadge status={order.status} />}
        action={<>
          <Link href="/dashboard/orders" className="button-secondary"><ArrowLeft aria-hidden="true" />Volver</Link>
          {isDispatched(order.status) ? <a href={`/dashboard/orders/${order.id}/remito`} className="button-secondary">Ver remito</a> : null}
          {canAssociate ? <Link href={`/dashboard/orders/${order.id}/asociar`} className="button-primary"><PackagePlus aria-hidden="true" />Asociar pallets</Link> : null}
        </>}
      />
      {driverResult === "assigned" && <DismissibleNotice variant="success" announce label="Cerrar aviso de chofer asignado">Chofer asignado correctamente.</DismissibleNotice>}
      {driverResult === "error" && <InlineAlert variant="danger">No se pudo asignar el chofer. Verificá que esté activo y pertenezca a tu empresa.</InlineAlert>}
      {/* TRZ-100: el armado contra el pedido del ERP, a la vista sin importar la pestaña. */}
      {linesComparison?.hasLines ? (mismatchedLines.length > 0
        ? <DismissibleNotice variant="warning" label="Cerrar aviso sobre el pedido del ERP">
            El armado no coincide con lo pedido: {mismatchedLines.map((row) => `${row.productName}, ${differenceWarning(row)}`).join("; ")}. Se puede seguir armando, pero no se puede confirmar el despacho hasta que coincida con lo pedido.
          </DismissibleNotice>
        : <DismissibleNotice variant="success" label="Cerrar aviso sobre el pedido del ERP">El armado coincide con el pedido del ERP.</DismissibleNotice>) : null}

      <OrderProgress status={order.status} />

      <Panel title="Información de la orden" description="Destino, fechas y estado operativo."
        aside={printHref ? <Link href={printHref} className="button-secondary button-sm"><Printer aria-hidden="true" />Etiquetas</Link> : undefined}
        footer={<div className="w-full"><DriverAssignmentForm orderId={order.id} currentDriverId={order.driverId} currentDriverName={order.driverName} /></div>}>
        <Facts items={[
          { label: "Distribuidor de destino", value: order.distributorName },
          { label: "Fecha estimada de despacho", value: formatOrderDate(order.estimatedDispatchDate) },
          { label: "Origen", value: <OrderOrigin sourceSystem={order.origin?.sourceSystem} externalId={order.origin?.externalId} syncedAt={order.origin?.syncedAt} /> },
          { label: "Creada el", value: new Date(order.createdAt).toLocaleDateString("es-AR") },
          { label: "Chofer asignado", value: order.driverName ?? <span className="ink-3">Sin asignar</span> },
          { label: "Pallets validados", value: palletValidations.length ? `${validatedCount} de ${palletValidations.length}` : "—" },
        ]} />
        {order.notes ? (
          <div className="mt-4 border-t border-[var(--line)] pt-3.5">
            <p className="label mb-1.5">Observaciones</p>
            <p className="text-[13px] text-[var(--ink-2)]">{order.notes}</p>
          </div>
        ) : null}
      </Panel>

      <TabNav label="Secciones de la orden" items={tabs.map((value) => ({
        href: tabHref(value),
        active: value === tab,
        label: value === "pedido" ? "Pedido" : value === "pallets" ? "Pallets" : "Notificaciones",
        count: value === "pedido" ? linesComparison?.rows.length : value === "pallets" ? associatedPallets.length : orderNotifications.length,
      }))} />

      {tab === "pedido" && linesComparison ? <OrderLinesPanel {...linesComparison} palletCount={associatedPallets.length} /> : null}

      {tab === "notificaciones" ? <OrderNotificationsColumns notifications={orderNotifications} /> : null}

      {tab === "pallets" ? <>
      <section className="section-stack">
        <SectionHeader title="Pallets asociados" description="Mercadería vinculada actualmente a esta orden."
          action={printHref ? <Link href={printHref} className="button-secondary button-sm"><Printer aria-hidden="true" />Imprimir etiquetas</Link> : undefined} />

        {associatedPallets.length === 0 ? (
          <div className="surface"><EmptyState title="Orden sin pallets asociados" description="Los pallets incorporados a esta orden aparecerán acá con su estado."
            action={canAssociate ? <Link href={`/dashboard/orders/${order.id}/asociar`} className="button-primary">Asociar pallets</Link> : undefined} /></div>
        ) : (
          <TableShell label="Pallets asociados a la orden" mobileLayout="rows">
            <table role="table" aria-label="Pallets asociados a la orden" className="data-table min-w-[720px]">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">QR</th>
                  <th role="columnheader" scope="col">Producto</th>
                  <th role="columnheader" scope="col">Lote</th>
                  <th role="columnheader" scope="col">Ubicación</th>
                  <th role="columnheader" scope="col">Estado</th>
                  {canAssociate && (
                    <th role="columnheader" scope="col" className="text-right">Acciones</th>
                  )}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {associatedPallets.map((pallet) => (
                  <tr role="row" key={pallet.id}>
                    <td role="cell" data-label="QR" className="mobile-primary code break-all font-semibold">{pallet.qrCode}</td>
                    <td role="cell" data-label="Producto" className="mobile-wide">
                      {pallet.productName} <span className="code ink-3">({pallet.productSku})</span>
                    </td>
                    <td role="cell" data-label="Lote">{pallet.batchNumber}</td>
                    <td role="cell" data-label="Ubicación" className={`mobile-priority code break-all text-xs ${pallet.location ? "" : "ink-3"}`}>
                      {formatPalletLocation(pallet.location)}
                    </td>
                    <td role="cell" data-label="Estado" className="mobile-priority">
                      <PalletStatusBadge status={pallet.status} />
                    </td>
                    {canAssociate && (
                      <td role="cell" data-label="Acciones" className="mobile-actions text-right">
                        <DissociatePalletButton
                          orderId={order.id}
                          palletId={pallet.id}
                          qrCode={pallet.qrCode}
                          disabled={validatedAtByPalletId.get(pallet.id) != null}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )}
      </section>

      {canAssociate ? (
        <DismissibleNotice label="Cerrar aviso sobre asociar pallets">
          Para sumar pallets, entrá a <Link href={`/dashboard/orders/${order.id}/asociar`} className="font-semibold underline">Asociar pallets</Link>: ahí ves el pedido, los pallets disponibles y podés armar uno nuevo.
        </DismissibleNotice>
      ) : (
        <DismissibleNotice label="Cerrar aviso sobre asociar pallets">
          Esta orden ya no admite asociar pallets (estado:{" "}
          <span className="font-medium">{ORDER_STATUS_LABELS[order.status]}</span>).
        </DismissibleNotice>
      )}
      </> : null}
    </div>
  );
}
