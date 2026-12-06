import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { formatOrderDate, orderDisplayCode } from "@/lib/orders/display";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { requireUserProfile, hasRole } from "@/lib/auth/session";
import { formatSyncedAt } from "@/components/erp/erp-origin";
import { ErpSyncPanel } from "@/components/erp/erp-sync-panel";
import { isErpEnabled } from "@/lib/erp-sync/enabled";
import { getLatestErpSyncRun } from "@/lib/erp-sync/queries";
import { canCreateManualOrders, ERP_ORDERS_NOTICE } from "@/lib/orders/erp-policy";
import { DismissibleNotice } from "@/components/ui/dismissible-notice";
import { createClient } from "@/lib/supabase/server";
import { EmptyState, OrderStatusBadge, PageHeader, TableShell } from "@/components/ui/design-system";
import { FilterDisclosure } from "@/components/ui/filter-disclosure";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { orderRowActions } from "@/lib/orders/row-actions";
import type { OrderStatus } from "@/lib/types";
import { ORDER_STATUS_LABELS } from "@/lib/orders/labels";
import {
  applyOrderFilters, countPanelFilters, hasOrderFilters, matchesOrderSearch, readOrderFilters, type OrderSearchParams,
} from "@/lib/orders/filters";

export const metadata: Metadata = {
  title: "Órdenes de despacho | TrazFlow",
};

type OrderPalletRow = { pallet_id: string; expected: boolean | null; validated_at: string | null };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<OrderSearchParams> }) {
  const profile = await requireUserProfile();
  const supabase = await createClient();

  const isLogisticsManager = hasRole(profile, "logistics_manager");
  const erpEnabled = await isErpEnabled(profile.companyId);
  const showErpSync = isLogisticsManager && erpEnabled;
  // Con ERP, las órdenes solo entran por la sincronización (TRZ-102).
  const canCreateOrders = isLogisticsManager && canCreateManualOrders(erpEnabled);
  const lastRun = showErpSync ? await getLatestErpSyncRun(profile.companyId) : null;

  const filters = readOrderFilters(await searchParams);
  const filtered = hasOrderFilters(filters);
  const panelCount = countPanelFilters(filters);
  const { data: distributors, error: distributorsError } = await supabase.from("distributors")
    .select("id, name").eq("company_id", profile.companyId).order("name");
  if (distributorsError) throw new Error("No se pudieron cargar las distribuidoras.");

  const query = supabase
    .from("dispatch_orders")
    .select("id, status, estimated_dispatch_date, created_at, notes, source_system, external_id, synced_at, distributors ( name ), order_pallets ( pallet_id, expected, validated_at )")
    .eq("company_id", profile.companyId);
  const [{ data: orders, error }, { count: totalCount, error: countError }] = await Promise.all([
    applyOrderFilters(query, filters).order("created_at", { ascending: false }),
    supabase.from("dispatch_orders").select("id", { count: "exact", head: true }).eq("company_id", profile.companyId),
  ]);

  if (error) {
    throw new Error(`No se pudieron cargar las órdenes: ${error.message}`);
  }
  if (countError) throw new Error(`No se pudieron contar las órdenes: ${countError.message}`);

  const rows = (orders ?? []).map((order) => {
    const distributor = Array.isArray(order.distributors) ? order.distributors[0] : order.distributors;
    const linked = (order.order_pallets ?? []) as OrderPalletRow[];
    const pallets = linked.filter((pallet) => pallet.expected);
    return {
      ...order,
      displayCode: orderDisplayCode({ id: order.id, sourceSystem: order.source_system, externalId: order.external_id }),
      distributorName: (distributor?.name as string | undefined) ?? null,
      expectedPallets: pallets.length,
      validatedPallets: pallets.filter((pallet) => pallet.validated_at).length,
      palletIds: [...new Set(linked.map((pallet) => pallet.pallet_id))],
    };
  }).filter((order) => matchesOrderSearch({
    displayCode: order.displayCode, externalId: order.external_id, distributorName: order.distributorName, notes: order.notes,
  }, filters.q));
  const total = totalCount ?? rows.length;

  const clearLink = <Link href="/dashboard/orders" className="button-secondary">Limpiar filtros</Link>;

  return (
    <div className="app-page">
      {/* Los estados cambian solos mientras depósito despacha y el chofer entrega. */}
      <AutoRefresh />
      <PageHeader
        title="Órdenes de despacho"
        description="Gestioná y consultá el estado de los envíos a cada distribuidora."
        action={canCreateOrders ? (
          <Link href="/dashboard/orders/new" className="button-primary">
            <Plus aria-hidden="true" />Nueva orden
          </Link>
        ) : undefined}
      />

      {isLogisticsManager && erpEnabled ? <DismissibleNotice label="Cerrar aviso sobre órdenes del ERP">{ERP_ORDERS_NOTICE}</DismissibleNotice> : null}

      {showErpSync ? <ErpSyncPanel lastRun={lastRun} variant="strip" /> : null}

      <section className="section-stack" aria-label="Listado de órdenes">
        {/* Un solo formulario GET: la búsqueda queda a la vista y el resto de los filtros se pliega. Funciona sin JS y
            los filtros quedan en la URL. */}
        <form key={JSON.stringify(filters)} method="get" action="/dashboard/orders" className="list-toolbar" aria-label="Filtrar órdenes">
          <div className="list-toolbar-search">
            <Search aria-hidden="true" className="list-toolbar-search-icon" />
            <input type="search" name="q" defaultValue={filters.q} placeholder="Buscá por código, distribuidora o código del ERP"
              aria-label="Buscar por código, distribuidora o código del ERP" className="list-toolbar-input" />
            {/* Botón por defecto del formulario: Enter en la búsqueda envía, aunque el panel de filtros esté plegado. */}
            <button type="submit" tabIndex={-1} aria-hidden="true" className="sr-only">Buscar</button>
          </div>
          <FilterDisclosure activeCount={panelCount} defaultOpen={panelCount > 0}>
              <label className="form-label">Estado
                <select name="status" defaultValue={filters.status} className="form-control mt-1.5">
                  <option value="">Todos los estados</option>
                  {Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="form-label">Distribuidora
                <select name="distributor" defaultValue={filters.distributor} className="form-control mt-1.5">
                  <option value="">Todas las distribuidoras</option>
                  {(distributors ?? []).map(distributor => <option key={distributor.id} value={distributor.id}>{distributor.name}</option>)}
                  {filters.distributor && !distributors?.some(distributor => distributor.id === filters.distributor)
                    ? <option value={filters.distributor}>Distribuidora no disponible</option> : null}
                </select>
              </label>
              <fieldset className="min-w-0">
                <legend className="form-label">Fecha de despacho</legend>
                <div className="list-toolbar-range">
                  <input type="date" name="from" defaultValue={filters.from} aria-label="Fecha de despacho desde" className="form-control" />
                  <span aria-hidden="true">a</span>
                  <input type="date" name="to" defaultValue={filters.to} aria-label="Fecha de despacho hasta" className="form-control" />
                </div>
              </fieldset>
              <label className="form-label">Origen
                <select name="origin" defaultValue={filters.origin} className="form-control mt-1.5">
                  <option value="">Todos</option>
                  <option value="erp">ERP</option>
                  <option value="manual">Manual</option>
                </select>
              </label>
              <div className="list-toolbar-actions">
                <button type="submit" className="button-primary">Aplicar filtros</button>
                {filtered ? clearLink : null}
              </div>
          </FilterDisclosure>
        </form>

        {rows.length === 0 ? <div className="surface"><EmptyState title={filtered ? "No hay órdenes con estos filtros" : "Todavía no hay órdenes"}
          description={filtered ? "Probá otra búsqueda, estado, distribuidora o fecha, o limpiá los filtros." : "Los envíos registrados para tu empresa aparecerán acá."}
          action={filtered ? clearLink : canCreateOrders ? <Link href="/dashboard/orders/new" className="button-primary">Nueva orden</Link> : undefined}
        /></div> : <>
          <p className="list-count" aria-live="polite">{rows.length} de {total} {total === 1 ? "orden" : "órdenes"}</p>
          <TableShell label="Órdenes de despacho registradas" mobileLayout="rows">
            <table role="table" aria-label="Órdenes de despacho registradas" className="data-table min-w-[860px]">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Código</th>
                  <th role="columnheader" scope="col">Distribuidora</th>
                  <th role="columnheader" scope="col">Fecha despacho</th>
                  <th role="columnheader" scope="col" className="text-right">Pallets</th>
                  <th role="columnheader" scope="col">Estado</th>
                  <th role="columnheader" scope="col">Origen</th>
                  <th role="columnheader" scope="col" className="text-right"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((order) => {
                  const actions = orderRowActions(order, isLogisticsManager);
                  return (
                    <tr role="row" key={order.id}>
                      <td role="cell" data-label="Código" className="mobile-primary">
                        <Link href={`/dashboard/orders/${order.id}`} title={order.id} className="code order-code-link">{order.displayCode}</Link>
                      </td>
                      <td role="cell" data-label="Distribuidora" className="mobile-wide">
                        <span className="body-strong">{order.distributorName ?? "—"}</span>
                        {/* Las observaciones dejan de ocupar una columna: van como línea secundaria. */}
                        {order.notes ? <span className="table-secondary block max-w-80" title={order.notes}>{order.notes}</span> : null}
                      </td>
                      <td role="cell" data-label="Fecha despacho" className="mobile-priority whitespace-nowrap">
                        {formatOrderDate(order.estimated_dispatch_date)}
                      </td>
                      <td role="cell" data-label="Pallets validados" className="text-right num whitespace-nowrap"
                        title={order.expectedPallets ? `${order.validatedPallets} validados de ${order.expectedPallets} asociados` : "Sin pallets asociados"}>
                        {order.expectedPallets ? `${order.validatedPallets}/${order.expectedPallets}` : "—"}
                      </td>
                      <td role="cell" data-label="Estado" className="mobile-priority">
                        <OrderStatusBadge status={order.status as OrderStatus} />
                      </td>
                      <td role="cell" data-label="Origen">
                        {order.source_system === "erp" ? (
                          <span className="origin-cell">
                            <span className="origin-main"><b>ERP</b>{order.external_id ? <span className="code" title="Identificador en el ERP">{order.external_id}</span> : null}</span>
                            {order.synced_at ? <span className="origin-sync">Sincronizado {formatSyncedAt(order.synced_at)}</span> : null}
                          </span>
                        ) : <span className="origin-manual">Manual</span>}
                      </td>
                      <td role="cell" className="mobile-actions text-right">
                        <div className="table-row-actions">
                          <RowActionsMenu label={`Acciones de la orden ${order.displayCode}`} actions={actions} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableShell>
        </>}
      </section>
    </div>
  );
}
