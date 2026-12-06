"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QrScanner } from "@/components/pallet-validation/qr-scanner";
import { PalletContentList } from "@/components/pallets/content-list";
import { InlineAlert } from "@/components/ui/design-system";
import { ScanButton } from "@/components/ui/scan-button";
import { reviewInventoryChanges } from "@/lib/inventory-count/actions";
import { startInventorySession, scanInventorySession, closeInventorySession, getInventorySession, listInventorySessions, type InventoryItem, type InventorySession } from "@/lib/inventory-count/persistent-actions";
import { createReviewPredicate, type InventoryReview } from "@/lib/inventory-count/history";
import type { WarehouseLocation } from "@/lib/locations/types";
import type { Pallet } from "@/lib/types";

type Warehouse = { code: string; name: string; active: boolean };
type Observation = { pallet: Pallet; kind: "matched" | "different" };

export function InventoryCountPanel({ warehouses, locations }: { warehouses: Warehouse[]; locations: WarehouseLocation[] }) {
  const [sessions, setSessions] = useState<InventorySession[]>([]);
  const [session, setSession] = useState<InventorySession | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [listError, setListError] = useState(false);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [warehouse, setWarehouse] = useState("");
  const [location, setLocation] = useState("");
  const [expected, setExpected] = useState<Pallet[] | null>(null);
  const [startedAt, setStartedAt] = useState("");
  const [finishedAt, setFinishedAt] = useState("");
  const [review, setReview] = useState<InventoryReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const locked = useRef(false);
  const reviewGeneration = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const focus = () => requestAnimationFrame(() => input.current?.focus());
  useEffect(() => { if (expected && !camera && !busy) input.current?.focus(); }, [expected, camera, busy]);

  const refreshSessions = useCallback(async () => {
    setSessionsLoading(true);
    try { setSessions(await listInventorySessions()); setListError(false); }
    catch { setListError(true); }
    finally { setSessionsLoading(false); }
  }, []);
  useEffect(() => { const timer = setTimeout(() => { void refreshSessions(); }, 0); return () => clearTimeout(timer); }, [refreshSessions]);
  async function openSession(id: string) {
    const result = await getInventorySession(id);
    setSession(result.session); setItems(result.items);
    setWarehouse(result.session.warehouse_code); setLocation(result.session.location_id ?? "");
    setStartedAt(result.session.started_at); setFinishedAt(result.session.captured_at);
    setExpected(result.items.filter(item => item.expected).map(item => item.snapshot));
    setObservations(result.items.filter(item => item.scanned_snapshot).map(item => ({
      pallet: item.scanned_snapshot!,
      kind: item.final_classification === "different" || !item.expected || (result.session.location_id !== null && item.scanned_snapshot!.currentLocationId !== result.session.location_id) ? "different" as const : "matched" as const,
    })));
    setReview(null);
    return result;
  }
  async function selectSession(id: string) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setMessage(null);
    try { await openSession(id); }
    catch { setMessage({ error: true, text: "No se pudo recuperar el inventario." }); }
    finally { locked.current = false; setBusy(false); }
  }
  async function begin() {
    if (!warehouse || locked.current) return;
    locked.current = true; setBusy(true); setMessage(null);
    try {
      const id = await startInventorySession(warehouse, location);
      try { await openSession(id); }
      catch { setMessage({ error: true, text: "El inventario se creó, pero no se pudo abrir. Recuperalo desde la lista." }); }
      await refreshSessions();
    }
    catch { setMessage({ error: true, text: "No se pudo iniciar el conteo. Revisá el alcance e intentá nuevamente." }); }
    finally { locked.current = false; setBusy(false); }
  }
  const refreshReview = useCallback(async () => {
    if (!expected || !startedAt || session?.closed_at) return;
    const generation = ++reviewGeneration.current;
    setReviewing(true); setReview(null);
    try {
      const ids = [...new Set([...expected.map(item => item.id), ...observations.map(item => item.pallet.id)])];
      const result = await reviewInventoryChanges(warehouse, location, startedAt, ids);
      if (generation === reviewGeneration.current) setReview(result);
    } catch { if (generation === reviewGeneration.current) setReview({ available: false, movedIds: [], current: [] }); }
    finally { if (generation === reviewGeneration.current) setReviewing(false); }
  }, [expected, observations, warehouse, location, startedAt, session?.closed_at]);
  useEffect(() => {
    if (!expected || session?.closed_at) return;
    const generationRef = reviewGeneration;
    const initial = setTimeout(() => { void refreshReview(); }, 0);
    const timer = setInterval(() => { void refreshReview(); }, 30000);
    return () => { clearTimeout(initial); clearInterval(timer); generationRef.current++; };
  }, [expected, refreshReview, session?.closed_at]);
  const scan = useCallback(async (value: string) => {
    setCamera(false);
    if (locked.current || !value.trim() || !expected) return;
    locked.current = true; setBusy(true); setMessage(null);
    try {
      if (!session || session.closed_at) throw new Error("Inventario cerrado");
      const { outcome, palletId } = await scanInventorySession(session.id, value);
      if (outcome !== "saved") {
        const texts: Record<string, string> = { duplicate: "Este pallet ya fue contado.", unknown: "El pallet no existe o no está disponible para tu empresa.", other_warehouse: "El pallet pertenece a otro depósito o no tiene depósito asignado.", not_in_warehouse: "El pallet no figura actualmente en depósito." };
        setMessage({ error: true, text: texts[outcome] ?? "No se pudo registrar el pallet." });
        void refreshReview(); return;
      }
      try {
        const updated = await openSession(session.id);
        const item = updated.items.find(row => row.pallet_id === palletId);
        const different = item && (!item.expected || (updated.session.location_id !== null && item.scanned_snapshot?.currentLocationId !== updated.session.location_id));
        setMessage({ error: Boolean(different), text: different ? "Pallet encontrado fuera del alcance esperado. Requiere revisión." : "Pallet contado." });
      }
      catch { setMessage({ error: true, text: "El escaneo se guardó, pero no se pudo actualizar la vista. Volvé a abrir el inventario." }); }
    } catch {
      let closed = false;
      if (session) {
        try { closed = Boolean((await openSession(session.id)).session.closed_at); } catch { /* Conservar el código para reintentar. */ }
      }
      setMessage({ error: true, text: closed ? "El inventario ya fue cerrado; no admite nuevos escaneos." : "No se pudo confirmar el guardado. Conservá el código e intentá nuevamente." });
      return;
    }
    finally { locked.current = false; setBusy(false); focus(); }
    setCode("");
  }, [session, refreshReview, expected]);
  async function closeCount() {
    if (!session || session.closed_at || locked.current) return;
    locked.current = true; setBusy(true); setMessage(null);
    try { await closeInventorySession(session.id); await openSession(session.id); await refreshSessions(); setMessage({ error: false, text: "Inventario cerrado." }); }
    catch { setMessage({ error: true, text: "No se pudo confirmar el cierre. Volvé a consultar el inventario." }); }
    finally { locked.current = false; setBusy(false); }
  }
  const matched = new Set(observations.filter(item => item.kind === "matched").map(item => item.pallet.id));
  const pending = expected?.filter(item => !matched.has(item.id)) ?? [];
  const differences = observations.filter(item => item.kind === "different");
  const expectedById = new Map((expected ?? []).map(item => [item.id, item]));
  const itemsById = new Map(items.map(item => [item.pallet_id, item]));
  const needsLiveReview = createReviewPredicate(review);
  const observationNeedsReview = (pallet: Pallet) => session?.closed_at ? itemsById.get(pallet.id)?.final_review !== false : needsLiveReview(expectedById.get(pallet.id) ?? pallet);
  const pendingNeedsReview = (pallet: Pallet) => session?.closed_at ? itemsById.get(pallet.id)?.final_review !== false : needsLiveReview(pallet);
  const reviewCount = new Set([...pending.filter(pendingNeedsReview).map(item => item.id), ...observations.filter(item => item.kind === "different" || observationNeedsReview(item.pallet)).map(item => item.pallet.id)]).size;
  return <div className="space-y-5">
    <div className="surface space-y-4 p-5">
      <h2 className="text-lg font-bold">Inventarios guardados</h2>
      {listError && <InlineAlert variant="warning">No se pudo consultar la lista de inventarios.</InlineAlert>}
      <button type="button" className="button-secondary" disabled={busy || sessionsLoading} onClick={() => void refreshSessions()}>Actualizar lista</button>
      {sessionsLoading ? <p role="status">Cargando inventarios…</p> : sessions.length === 0 ? <p>{listError ? "La lista no está disponible." : "No hay inventarios guardados."}</p> : <ul className="space-y-2">{sessions.map(item => <li key={item.id}><button type="button" className="button-secondary" disabled={busy} onClick={() => void selectSession(item.id)}>{item.warehouse_code} · {item.closed_at ? "Cerrado" : "Abierto"} · {new Date(item.started_at).toLocaleString("es-AR")}</button></li>)}</ul>}
      <p className="text-sm text-[var(--ink-2)]">Los escaneos se guardan en la sesión. El conteo no modifica ubicaciones ni stock.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor="count-warehouse" className="text-sm font-semibold">Depósito</label><select id="count-warehouse" className="form-control mt-1" value={warehouse} disabled={busy || expected !== null} onChange={event => { setWarehouse(event.target.value); setLocation(""); }}><option value="">Seleccioná un depósito</option>{warehouses.map(w => <option key={w.code} value={w.code}>{w.code} · {w.name}{w.active ? "" : " (inactivo)"}</option>)}</select></div>
        <div><label htmlFor="count-location" className="text-sm font-semibold">Ubicación (opcional)</label><select id="count-location" className="form-control mt-1" value={location} disabled={!warehouse || busy || expected !== null} onChange={event => setLocation(event.target.value)}><option value="">Todo el depósito</option>{locations.filter(item => item.warehouse_code === warehouse).map(item => <option key={item.id} value={item.id}>{item.code}</option>)}</select></div>
      </div>
      {expected === null ? <button type="button" className="button-primary" disabled={!warehouse || busy} onClick={begin}>{busy ? "Cargando…" : "Iniciar conteo"}</button> : <button type="button" className="button-secondary" disabled={busy} onClick={() => { setExpected(null); setSession(null); setItems([]); setObservations([]); setReview(null); setStartedAt(""); setFinishedAt(""); setMessage(null); }}>Cambiar alcance y reiniciar</button>}
    </div>
    {message && <div aria-live="polite"><InlineAlert variant={message.error ? "warning" : "success"}>{message.text}</InlineAlert></div>}
    {expected !== null && <>
      {!session?.closed_at && <div className="surface space-y-4 p-5">
        <form onSubmit={event => { event.preventDefault(); void scan(code); }} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1"><label htmlFor="count-code" className="text-sm font-semibold">Código del pallet</label><input ref={input} id="count-code" className="form-control mt-1" value={code} onChange={event => setCode(event.target.value)} disabled={busy} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={512} placeholder="Escaneá o ingresá el código" /></div>
          <button className="button-primary" disabled={busy || !code.trim()}>{busy ? "Consultando…" : "Contar"}</button>
        </form>
        <ScanButton disabled={busy} busy={busy} onClick={() => setCamera(true)} label="Escanear con cámara" busyLabel="Consultando…" />
      </div>}
      <div className="surface space-y-4 p-5" aria-live="polite"><h2 className="text-lg font-bold">Progreso</h2><p>Estado: {session?.closed_at ? "Cerrado" : "Abierto"} {session?.closed_at && `· Cierre: ${new Date(session.closed_at).toLocaleString("es-AR")} · Cerrado por: ${session.closed_by_name ?? session.closed_by}`} · Responsable: {session?.started_by_name ?? session?.started_by}</p><p>Esperados: {expected.length} · Coincidencias: {matched.size} · Pendientes: {pending.length} · Diferencias: {differences.length} · Requieren revisión: {reviewCount}</p><p className="text-sm text-[var(--ink-2)]">El inventario compara los pallets con la información registrada al iniciar el conteo. Los movimientos realizados durante el inventario pueden generar diferencias que requieren revisión.</p><p className="text-sm text-[var(--ink-2)]">Consulta iniciada: {new Date(startedAt).toLocaleString("es-AR")} · Carga finalizada: {new Date(finishedAt).toLocaleString("es-AR")}</p>{!session?.closed_at && <button type="button" className="button-secondary" disabled={reviewing} onClick={() => void refreshReview()}>{reviewing ? "Revisando movimientos…" : "Actualizar revisión de movimientos"}</button>}{!session?.closed_at && !review?.available && <p className="text-sm text-[var(--caution)]">{reviewing ? "Consultando historial…" : "No se pudo confirmar el historial; las diferencias requieren revisión."}</p>}</div>
      <section className="surface space-y-3 p-5"><h2 className="text-lg font-bold">Pallets contados y diferencias</h2>{observations.length === 0 ? <p>Aún no se escanearon pallets.</p> : observations.map(({ pallet, kind }) => <article key={pallet.id} className="rounded border p-3"><p className="font-semibold break-all">{pallet.qrCode} · {kind === "matched" ? observationNeedsReview(pallet) ? "Coincide · Requiere revisión" : "Coincide" : location && pallet.currentLocationId !== location ? "Encontrado en ubicación diferente · Requiere revisión" : "No incluido en la lista inicial · Requiere revisión"}</p>{(kind === "different" || observationNeedsReview(pallet)) && <p className="text-sm">{session?.closed_at ? "Resultado conservado al cerrar." : review?.movedIds.includes(pallet.id) ? "Movimiento posterior detectado." : review?.available && observationNeedsReview(pallet) ? "El estado actual cambió o no está disponible." : review?.available ? "Sin movimiento posterior registrado; el historial puede estar incompleto." : "Historial no disponible; verificar manualmente."}</p>}<p className="text-sm">Ubicación registrada: {pallet.currentLocation || "Sin ubicación"} · {pallet.status === "assigned" ? "Asignado" : "En depósito"}</p><PalletContentList items={pallet.contents ?? []} /></article>)}</section>
      <section className="surface space-y-3 p-5"><h2 className="text-lg font-bold">Pendientes de escaneo</h2>{pending.length === 0 ? <p>{expected.length === 0 ? "No hay pallets esperados en este alcance." : "No quedan pallets pendientes."}</p> : pending.map(pallet => <article key={pallet.id} className="rounded border p-3"><p className="font-semibold break-all">{pallet.qrCode} · {pendingNeedsReview(pallet) ? "Pendiente · Requiere revisión" : "Pendiente de escaneo"}</p>{pendingNeedsReview(pallet) && <p className="text-sm">{session?.closed_at ? "Resultado conservado al cerrar." : review?.movedIds.includes(pallet.id) ? "Movimiento posterior detectado." : review?.available ? "El estado actual cambió o no está disponible." : "Historial no disponible; verificar manualmente."}</p>}<p className="text-sm">Ubicación: {pallet.currentLocation || "Sin ubicación"} · {pallet.status === "assigned" ? "Asignado" : "En depósito"}</p><PalletContentList items={pallet.contents ?? []} /></article>)}</section>
      {!session?.closed_at && <button type="button" className="button-primary" disabled={busy} onClick={() => void closeCount()}>Cerrar inventario</button>}
    </>}
    {camera && <QrScanner palletFormats disabled={busy} onCancel={() => { setCamera(false); focus(); }} onScan={scan} />}
  </div>;
}
