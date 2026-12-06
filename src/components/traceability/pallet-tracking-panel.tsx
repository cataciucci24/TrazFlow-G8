"use client";
import { PalletContentList } from "@/components/pallets/content-list";


import Link from "next/link";
import { useMemo, useState } from "react";

import { ErpOriginCell } from "@/components/erp/erp-origin";
import { PalletRowActions } from "@/components/pallets/pallet-actions";
import { PALLET_STATUS_LABELS } from "@/lib/pallets/labels";
import type { ExistingProduct, PalletWithHistory, ProductBatch } from "@/lib/types";
import { Printer, Search } from "lucide-react";
import { EmptyState, PalletStatusBadge, SectionHeader, TableShell } from "@/components/ui/design-system";
import { FilterDisclosure } from "@/components/ui/filter-disclosure";

// Las etiquetas salen de PALLET_STATUS_LABELS para que tarjetas, filtro y badges digan lo mismo.
const statusCards = ["in_warehouse", "assigned", "in_transit", "delivered", "delivery_discrepancy"] as const;


function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-AR");
}
export function PalletTrackingPanel({
  pallets,
  existingBatches,
  existingProducts,
  initialStatus = "",
  erpManaged = false,
}: {
  pallets: PalletWithHistory[];
  existingBatches: ProductBatch[];
  existingProducts: ExistingProduct[];
  initialStatus?: string;
  /**
   * Con ERP (TRZ-100): solo se edita la cantidad de los pallets armados en TrazFlow contra un lote del ERP. Los
   * heredados de saldos del ERP y los de lotes manuales no se editan.
   */
  erpManaged?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState(initialStatus);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const locations = useMemo(() => Array.from(new Set(pallets.map((pallet) => pallet.currentLocation?.trim() || ""))).sort((a, b) => a.localeCompare(b, "es-AR")), [pallets]);
  const query = normalize(search.trim());
  const visiblePallets = pallets.filter((pallet) =>
    (!location || (pallet.currentLocation?.trim() || "") === location) &&
    (!status || pallet.status === status) &&
    (!query || [pallet.qrCode, pallet.productName, pallet.productSku, pallet.batchNumber, pallet.origin?.externalId ?? "", ...(pallet.contents ?? []).flatMap((item) => [item.productName, item.productSku, item.batchNumber])].some((value) => normalize(value).includes(query))),
  );
  const hasFilters = Boolean(search || location || status);

  function clearFilters() {
    setSearch("");
    setLocation("");
    setStatus("");
  }

  return (
    <section className="section-stack" aria-label="Seguimiento de pallets">
      {/* Rediseño: buscador a la vista, estado en un control segmentado con cantidades (reemplaza las tarjetas de
          resumen) y el resto de los filtros detrás de "Filtros". */}
      <div className="list-toolbar" role="search" aria-label="Filtros de pallets">
        <div className="list-toolbar-search">
          <Search aria-hidden="true" className="list-toolbar-search-icon" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} type="search" aria-label="Buscar"
            placeholder="Código QR, producto, SKU, lote o id del ERP" className="list-toolbar-input" />
        </div>
        <FilterDisclosure activeCount={(location ? 1 : 0) + (status ? 1 : 0)} defaultOpen={Boolean(initialStatus)}>
          <label className="form-label">Ubicación
            <select value={location} onChange={(event) => setLocation(event.target.value)} className="form-control mt-1.5">
              <option value="">Todas las ubicaciones</option>
              {locations.map((value) => <option key={value || "none"} value={value}>{value || "Sin ubicación registrada"}</option>)}
            </select>
          </label>
          <label className="form-label">Estado
            <select value={status} onChange={(event) => setStatus(event.target.value)} className="form-control mt-1.5">
              <option value="">Todos los estados</option>
              {Object.entries(PALLET_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {hasFilters ? <div className="list-toolbar-actions"><button type="button" onClick={clearFilters} className="button-secondary">Limpiar filtros</button></div> : null}
        </FilterDisclosure>
      </div>

      <div className="seg" role="group" aria-label="Pallets por estado (tocá uno para filtrar)">
        <button type="button" className="seg-item" aria-pressed={!status} onClick={() => setStatus("")}>
          Todos <span className="seg-count">{pallets.length}</span>
        </button>
        {statusCards.map((value) => {
          const count = pallets.filter((pallet) => pallet.status === value).length;
          const isActive = status === value;
          return <button key={value} type="button" className="seg-item" aria-pressed={isActive} onClick={() => setStatus(isActive ? "" : value)}>
            <span aria-hidden="true" className={`seg-dot seg-dot-${value}`} />{PALLET_STATUS_LABELS[value]} <span className="seg-count">{count}</span>
          </button>;
        })}
      </div>

      <div className="section-stack">
        <SectionHeader
          title="Pallets registrados"
          action={<div className="flex flex-wrap items-center gap-3"><p role="status" className="list-count">Mostrando {visiblePallets.length} de {pallets.length}</p>{selectedIds.length > 0 && <Link href={`/dashboard/pallets/print?ids=${selectedIds.join(",")}`} className="button-primary button-sm"><Printer aria-hidden="true" />Imprimir selección ({selectedIds.length})</Link>}</div>}
        />
        {visiblePallets.length === 0 ? <div className="surface"><EmptyState
          title={pallets.length === 0 ? "Todavía no hay pallets" : "Sin resultados para estos filtros"}
          description={pallets.length === 0 ? "Los pallets registrados para tu empresa aparecerán acá." : "Cambiá la búsqueda o los filtros para encontrar otros pallets."}
          action={pallets.length > 0 && hasFilters ? <button type="button" onClick={clearFilters} className="button-secondary">Limpiar filtros</button> : undefined}
        /></div> : <TableShell label="Pallets registrados" mobileLayout="rows">
          <table role="table" aria-label="Pallets registrados" className="data-table min-w-[900px]">
            <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col"><span className="sr-only">Seleccionar</span></th><th role="columnheader" scope="col">Código</th><th role="columnheader" scope="col">Producto</th><th role="columnheader" scope="col">Lote</th><th role="columnheader" scope="col">Estado</th><th role="columnheader" scope="col">Ubicación</th><th role="columnheader" scope="col">Origen</th><th role="columnheader" scope="col" className="text-right">Acciones</th></tr></thead>
            <tbody role="rowgroup">
              {visiblePallets.map((pallet) => (
                <tr role="row" key={pallet.id}>
                  <td role="cell" data-label="Seleccionar">
                    <label className="touch-selection">
                      <input type="checkbox" className="form-check" aria-label={`Seleccionar pallet ${pallet.qrCode}`}
                        checked={selectedIds.includes(pallet.id)}
                        onChange={(event) => setSelectedIds((current) => event.target.checked ? [...current, pallet.id] : current.filter((id) => id !== pallet.id))} />
                      <span className="sr-only">Seleccionar para imprimir</span>
                    </label>
                  </td>
                  <td role="cell" data-label="Código" className="mobile-primary code font-semibold text-[var(--ink)]">{pallet.qrCode}</td>
                  <td role="cell" data-label="Producto" className="mobile-wide font-medium">{pallet.contents && pallet.contents.length > 1 ? <PalletContentList items={pallet.contents} /> : pallet.productName}</td>
                  <td role="cell" data-label="Lote" className="code text-[var(--ink-2)]">{pallet.batchNumber}</td>
                  <td role="cell" data-label="Estado" className="mobile-priority"><PalletStatusBadge status={pallet.status} /></td>
                  <td role="cell" data-label="Ubicación" className="mobile-priority text-[var(--ink-3)]">{pallet.currentLocation ?? "—"}</td>
                  <td role="cell" data-label="Origen" className="mobile-wide"><ErpOriginCell origin={pallet.origin} /></td>
                  <td role="cell" data-label="Acciones" className="mobile-actions text-right">
                    <div className="table-row-actions"><PalletRowActions pallet={pallet} existingBatches={existingBatches} existingProducts={existingProducts} erpManaged={erpManaged} /></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableShell>}
      </div>
    </section>
  );
}
