"use client";
import Link from "next/link";
import { useCallback, useMemo, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { resolvePalletScan } from "@/lib/scans/pallet-code-actions";
import { QrScanner } from "@/components/pallet-validation/qr-scanner";
import { PalletScanDetails } from "@/components/pallets/pallet-scan-details";
import { InlineAlert, SectionHeader, TableShell } from "@/components/ui/design-system";
import { createLocation, assignLocation } from "@/lib/locations/actions";
import { canLocatePallet, findScannedLocation } from "@/lib/locations/rules";
import { LOCATION_COORDINATES } from "@/lib/locations/coordinates";
import { formatLocationCoordinates } from "@/lib/locations/format";
import { DEFAULT_LAYOUT, type WarehouseLayout } from "@/lib/warehouses/layout";
import type { LocationActionState, WarehouseLocation } from "@/lib/locations/types";
import type { Pallet } from "@/lib/types";
import { activeWarehouses, warehouseLabel, type Warehouse } from "@/lib/warehouses/types";
import { LocationQr } from "./location-qr";
import { LocationGenerator } from "./location-generator";
import { useLocationFeedback } from "./use-location-feedback";
import { SearchableSelect } from "./searchable-select";
import { LocationsNavigation } from "./locations-navigation";
import { CapacityEditor } from "./capacity-editor";
import { occupancy, occupancyCounts } from "@/lib/locations/capacity";
import { suggestLocation } from "@/lib/locations/suggest";

const initial: LocationActionState = { error: null, success: null };
function Result({ state }: { state: LocationActionState }) {
  return <>{state.error && <InlineAlert variant="danger">{state.error}</InlineAlert>}{state.success && <InlineAlert variant="success">{state.success}</InlineAlert>}</>;
}
export function LocationsPanel({ locations, pallets, warehouses = [], layouts = {}, locationIds, companyId, canMove, canGenerate = false, initialPalletId = "" }: {
  locations: WarehouseLocation[]; pallets: Pallet[]; warehouses?: Warehouse[]; layouts?: Record<string, WarehouseLayout>; locationIds: Record<string, string | null>; companyId: string; canMove: boolean; canGenerate?: boolean; initialPalletId?: string;
}) {
  const router = useRouter();
  const created = useLocationFeedback();
  const moved = useLocationFeedback();
  const [creating, startCreate] = useTransition();
  const [moving, startMove] = useTransition();
  const [resolving, startResolving] = useTransition();
  const [palletId, setPalletId] = useState(initialPalletId);
  const [locationId, setLocationId] = useState("");
  const [scan, setScan] = useState<"pallet" | "location" | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanVersion, setScanVersion] = useState(0);
  const [filter, setFilter] = useState("");
  const [creationWarehouse, setCreationWarehouse] = useState("");
  const [editingCapacity, setEditingCapacity] = useState<WarehouseLocation | null>(null);
  const counts = useMemo(() => occupancyCounts(pallets), [pallets]);
  const pallet = pallets.find((p) => p.id === palletId);
  // TRZ-101: un pallet solo se ubica en su depósito (mover entre depósitos es una transferencia, fuera de alcance).
  const destinations = pallet?.warehouseCode ? locations.filter((l) => l.warehouse_code === pallet.warehouseCode) : locations;
  const destination = destinations.find((l) => l.id === locationId);
  const active = activeWarehouses(warehouses);
  const selectedWarehouse = creationWarehouse || (active.length === 1 ? active[0].code : "");
  const selectedLayout = selectedWarehouse ? layouts[selectedWarehouse] ?? DEFAULT_LAYOUT : null;
  const locationDescription = (location: WarehouseLocation) => formatLocationCoordinates(location, layouts[location.warehouse_code] ?? DEFAULT_LAYOUT);
  const sameLocation = Boolean(pallet && destination && locationIds[palletId] === locationId);
  const suggestion = canMove ? suggestLocation(pallet ? { ...pallet, currentLocationId: locationIds[pallet.id] ?? null } : undefined, companyId, warehouses, locations, counts) : { kind: "ineligible" as const };
  const destinationCount = destination ? counts.get(destination.id) ?? 0 : 0;
  const destinationOccupancy = destination ? occupancy(destinationCount, destination.capacity) : null;
  const clearMoveError = moved.clearError;

  const choosePallet = useCallback((id: string) => {
    if (id !== palletId) setLocationId("");
    setPalletId(id);
  }, [palletId]);

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    created.clear();
    startCreate(async () => {
      try {
        const result = await createLocation(initial, data);
        created.show(result);
        if (result.success && form.isConnected) form.reset();
      } catch {
        created.show({ error: "No se pudo confirmar la creación. Actualizá el catálogo antes de volver a intentar.", success: null });
      }
    });
  }
  function submitMove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (moving || resolving || !pallet || !destination || sameLocation || !canLocatePallet(pallet.status)) return;
    const data = new FormData(event.currentTarget);
    moved.clear();
    setScanError(null);
    startMove(async () => {
      try {
        moved.show(await assignLocation(initial, data));
      } catch {
        moved.show({ error: "No se pudo confirmar el resultado del movimiento. Actualizá los datos antes de volver a intentar.", success: null });
      }
    });
  }
  const onScan = useCallback((value: string) => {
    setScan(null); setScanError(null); clearMoveError();
    if (scan === "pallet") {
      setScanVersion((version) => version + 1);
      const found = pallets.find((p) => p.qrCode === value && value === value.trim());
      if (found) { choosePallet(found.id); return; }
      startResolving(async () => {
        try {
          const identity = await resolvePalletScan(value);
          if (identity && pallets.some((p) => p.id === identity.id)) {
            choosePallet(identity.id);
          } else {
            choosePallet("");
            setScanError("El pallet no existe o no está disponible para ubicar.");
          }
        } catch {
          choosePallet("");
          setScanError("No se pudo consultar el código. Intentá nuevamente.");
        }
      });
    } else {
      const found = findScannedLocation(locations, value);
      if (!found) { setScanError("La ubicación no existe o no pertenece a tu empresa."); return; }
      const scannedPalletWarehouse = pallets.find((p) => p.id === palletId)?.warehouseCode;
      if (scannedPalletWarehouse && found.warehouse_code !== scannedPalletWarehouse) {
        setScanError(`La ubicación ${found.code} es del depósito ${found.warehouse_code} y el pallet está en ${scannedPalletWarehouse}.`);
        return;
      }
      setLocationId(found.id);
    }
  }, [scan, pallets, locations, palletId, clearMoveError, choosePallet, setScan]);
  return <div className="space-y-8">
    <LocationsNavigation canGenerate={canGenerate} canMove={canMove} />
    <section id="crear-ubicacion" className="surface scroll-mt-40 space-y-4 p-6 lg:scroll-mt-24">
      <SectionHeader title="Crear ubicación" description={`${active.length === 1 ? `Depósito ${warehouseLabel(active[0])} · ` : ""}Los códigos y coordenadas permanecen estables.`} />
      <form onSubmit={submitCreate} onChange={created.clearError} aria-busy={creating} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="form-label">Código único<input name="code" disabled={creating} required maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,39}" className="form-control mt-2" /></label>
        {active.length > 1 ? <SearchableSelect label="Depósito" placeholder="Seleccioná el depósito" name="warehouseCode" value={selectedWarehouse} required disabled={creating} options={active.map((warehouse) => ({ value: warehouse.code, label: warehouseLabel(warehouse) }))} onChange={(value) => { setCreationWarehouse(value); created.clearError(); }} /> : <input type="hidden" name="warehouseCode" value={selectedWarehouse} />}
        {selectedLayout?.map((level, index) => <label key={`${selectedWarehouse}-${index}`} className="form-label">{level.label}<input name={LOCATION_COORDINATES[index]} disabled={creating} required maxLength={40} className="form-control mt-2" /></label>)}
        {canGenerate && <label className="form-label">Capacidad máxima (pallets, opcional)<input name="capacity" type="number" min="1" max="2147483647" step="1" disabled={creating} className="form-control mt-2" /></label>}
        <button disabled={creating || !selectedLayout} className="button-primary self-end">{creating ? "Creando…" : "Crear ubicación"}</button>
        <div className="sm:col-span-2"><Result state={created.state} /></div>
      </form>
    </section>
    {canGenerate && <LocationGenerator warehouses={warehouses} layouts={layouts} />}
    <section id="consultar-pallet" className="surface scroll-mt-40 space-y-4 p-6 lg:scroll-mt-24">
      <SectionHeader title={canMove ? "Asignar o cambiar ubicación" : "Consultar ubicación de un pallet"} />
      <form onSubmit={submitMove} aria-busy={moving || resolving} className="space-y-4">
        <SearchableSelect label="Pallet" placeholder="Seleccionar pallet" name="palletId" value={palletId} required disabled={moving || resolving} options={pallets.map((p) => ({ value: p.id, label: `${p.qrCode} · ${p.productName}`, search: p.productSku }))} onChange={(value) => { choosePallet(value); clearMoveError(); setScanError(null); }} />
        <button type="button" className="button-secondary" disabled={moving || resolving} onClick={() => { setScanError(null); clearMoveError(); setScan("pallet"); }}>Escanear pallet</button>
        {pallet && <div className="space-y-2 text-sm"><p>Ubicación actual: <strong>{pallet.currentLocation ?? "Sin asignar"}</strong></p><Link className="table-action" href={`/dashboard/traceability?qr=${encodeURIComponent(pallet.qrCode)}`}>Ver ficha e historial</Link></div>}
        {pallet && <PalletScanDetails key={`${pallet.id}:${pallet.currentLocation}:${moved.state.success}:${scanVersion}`} qrCode={pallet.qrCode} />}
        {canMove && <>
          {suggestion.kind === "suggested" && <div className="rounded border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2"><strong>Ubicación sugerida</strong><p>{suggestion.location.warehouse_code} / {suggestion.location.code} · {locationDescription(suggestion.location)}</p><p>{suggestion.count}{suggestion.known ? ` / ${suggestion.location.capacity} pallets · ${Number(occupancy(suggestion.count, suggestion.location.capacity).percent?.toFixed(1))}% · ${occupancy(suggestion.count, suggestion.location.capacity).label}` : " pallets · Capacidad sin definir"}</p><p className="text-sm">{suggestion.known ? "Tiene el menor porcentaje de ocupación entre las ubicaciones disponibles." : "Tiene la menor cantidad de pallets entre las ubicaciones sin capacidad definida. El espacio disponible no está verificado: comprobalo físicamente."}</p><button type="button" className="button-secondary" disabled={moving || resolving} onClick={() => { setLocationId(suggestion.location.id); clearMoveError(); setScanError(null); }}>Aceptar sugerencia</button></div>}
          {suggestion.kind === "no_locations" && <InlineAlert>El depósito no tiene ubicaciones. Podés consultar el catálogo o seleccionar manualmente cuando exista una ubicación.</InlineAlert>}
          {suggestion.kind === "full" && <InlineAlert>No hay sugerencias disponibles: las ubicaciones con capacidad definida están completas. Podés elegir una manualmente.</InlineAlert>}
          <SearchableSelect label="Ubicación de destino" placeholder="Seleccionar ubicación" name="locationId" value={destination?.id ?? ""} required disabled={moving || resolving} options={destinations.map((l) => ({ value: l.id, label: `${l.warehouse_code} / ${l.code} · ${locationDescription(l)}` }))} onChange={(value) => { setLocationId(value); clearMoveError(); setScanError(null); }} />
          <button type="button" className="button-secondary" disabled={moving || resolving} onClick={() => { setScanError(null); clearMoveError(); setScan("location"); }}>Escanear ubicación</button>
          {destination && destinationOccupancy?.percent === null && <InlineAlert>La capacidad no está definida; no se puede verificar el espacio disponible. Comprobalo físicamente.</InlineAlert>}
          {destination && destinationOccupancy?.percent !== null && destinationOccupancy && destinationOccupancy.percent >= 100 && <InlineAlert>La ubicación está {destinationOccupancy.percent > 100 ? "con capacidad excedida" : "completa"}: {destinationCount} / {destination.capacity} pallets ({Number(destinationOccupancy.percent.toFixed(1))}%). La capacidad es orientativa.</InlineAlert>}
          <input type="hidden" name="expectedLocationId" value={palletId ? locationIds[palletId] ?? "" : ""} />
          {pallet && !canLocatePallet(pallet.status) && <InlineAlert variant="danger">El pallet ya no está en depósito.</InlineAlert>}
          {sameLocation && <InlineAlert>El pallet ya se encuentra en esta ubicación.</InlineAlert>}
          {pallet && destination && !sameLocation && <p className="text-sm">Confirmar movimiento de {pallet.qrCode}: {pallet.currentLocation ?? "Sin ubicación"} → {destination.warehouse_code} / {destination.code}</p>}
          <div className="flex flex-wrap gap-3"><button className="button-primary" disabled={moving || resolving || !pallet || !destination || !canLocatePallet(pallet.status) || sameLocation}>{moving ? "Registrando…" : "Confirmar ubicación"}</button><button type="button" className="button-secondary" disabled={moving || resolving} onClick={() => { moved.clearError(); setScanError(null); router.refresh(); }}>Actualizar datos</button></div>
          <Result state={moved.state} />
        </>}
        {scanError && <InlineAlert variant="danger">{scanError}</InlineAlert>}
      </form>
    </section>
    <section id="ubicaciones-disponibles" className="scroll-mt-40 space-y-4 lg:scroll-mt-24">
      <SectionHeader title="Ubicaciones disponibles" description="La capacidad es orientativa y no bloquea los movimientos." />
      <label className="form-label">Buscar por código<input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} className="form-control mt-2" /></label>
      <TableShell label="Catálogo de ubicaciones"><table className="data-table"><thead><tr><th>Depósito / Código</th><th>Coordenadas</th><th>Ocupación</th><th>Etiqueta</th>{canGenerate && <th>Capacidad</th>}</tr></thead><tbody>
        {locations.filter((l) => l.code.includes(filter.trim().toUpperCase())).map((l) => { const count = counts.get(l.id) ?? 0; const state = occupancy(count, l.capacity); return <tr key={l.id}><td className="font-mono">{l.warehouse_code} / {l.code}</td><td>{locationDescription(l)}</td><td><div>{count}{l.capacity === null ? " pallets" : ` / ${l.capacity} pallets · ${Number(state.percent?.toFixed(1))}%`}</div><div className="text-sm">{state.label}</div>{state.percent !== null && <div className="mt-1 h-2 w-28 overflow-hidden rounded bg-[var(--sunken-strong)]" role="progressbar" aria-label={`Ocupación de ${l.code}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(state.percent, 100)} aria-valuetext={`${Number(state.percent.toFixed(1))}%`}><div className={`h-full ${state.color}`} style={{ width: `${Math.min(state.percent, 100)}%` }} /></div>}</td><td><LocationQr location={l} layout={layouts[l.warehouse_code] ?? DEFAULT_LAYOUT} /></td>{canGenerate && <td><button type="button" className="table-action" onClick={() => setEditingCapacity(l)}>Editar capacidad</button></td>}</tr>; })}
      </tbody></table></TableShell>
      {locations.length === 0 && <p className="text-sm text-[var(--ink-3)]">Todavía no hay ubicaciones. Creá la primera para comenzar.</p>}
    </section>
    {scan && <QrScanner palletFormats={scan === "pallet"} title={scan === "location" ? "Escanear ubicación" : "Escanear pallet"} description="Apuntá la cámara al código QR de la etiqueta." disabled={moving || resolving} onCancel={() => setScan(null)} onScan={onScan} />}
    {editingCapacity && <CapacityEditor location={editingCapacity} count={counts.get(editingCapacity.id) ?? 0} onClose={() => setEditingCapacity(null)} />}
  </div>;
}
