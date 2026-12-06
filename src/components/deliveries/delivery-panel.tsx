"use client";

import { Check, TriangleAlert } from "lucide-react";

import { ObservedContentForm } from "@/components/pallets/observed-content-form";
import type { ObservedPalletItem } from "@/lib/pallets/item-input";
import { useCallback, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { resolvePalletScan } from "@/lib/scans/pallet-code-actions";
import { QrScanner } from "@/components/pallet-validation/qr-scanner";
import { PalletScanDetails } from "@/components/pallets/pallet-scan-details";
import { Modal } from "@/components/ui/modal";
import { Badge, EmptyState, InlineAlert, OperationProgress } from "@/components/ui/design-system";
import { ScanButton } from "@/components/ui/scan-button";
import { confirmDeliveryPallet } from "@/lib/deliveries/actions";
import type { DeliveryDiscrepancyType, DeliveryPallet, DeliveryResult } from "@/lib/deliveries/types";
import { deliveryClosingSummary, deliveryFeedback, feedbackVibration, hasItemDifference, type DeliveryFeedback } from "@/lib/deliveries/feedback";
import { ScanFeedback } from "@/components/deliveries/scan-feedback";
import type { OrderStatus } from "@/lib/types";

export function DeliveryPanel({ orderId, orderCode, status, pallets, canDeliver }: {
  orderId: string;
  /** Número de la orden para mostrar (el del ERP si vino de ahí). */
  orderCode?: string;
  status?: OrderStatus;
  pallets: DeliveryPallet[];
  canDeliver: boolean;
}) {
  const router = useRouter();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [damaged, setDamaged] = useState(false);
  const [pendingScan, setPendingScan] = useState<{ code: string; palletId?: string; canonical?: string } | null>(null);
  const pendingCode = pendingScan?.code ?? null;
  const [manualCode, setManualCode] = useState("");
  const [scanError, setScanError] = useState(false);
  const resolving = useRef(false);
  const [isResolving, startResolving] = useTransition();
  const [result, setResult] = useState<DeliveryResult | null>(null);
  const [feedback, setFeedback] = useState<DeliveryFeedback | null>(null);
  const [isPending, startTransition] = useTransition();
  const processed = pallets.filter((pallet) => pallet.deliveryOutcome !== null).length;
  const hasDiscrepancy = pallets.some((pallet) => pallet.deliveryOutcome !== null && pallet.deliveryOutcome !== "delivered");
  const expectedPallet = pallets.find((pallet) => pallet.id === pendingScan?.palletId);

  const readCode = useCallback((code: string) => {
    if (resolving.current || !code.trim()) return;
    setScannerOpen(false);
    setDamaged(false);
    setScanError(false);
    const known = pallets.find((pallet) => pallet.qrCode === code && code === code.trim());
    if (known) { setPendingScan({ code, palletId: known.id, canonical: known.qrCode }); return; }
    resolving.current = true;
    startResolving(async () => {
      try {
        const identity = await resolvePalletScan(code);
        setPendingScan({ code, palletId: identity?.id, canonical: identity?.qrCode });
      } catch { setScanError(true); }
      finally { resolving.current = false; }
    });
  }, [pallets]);

  const submit = useCallback((code: string, difference: DeliveryDiscrepancyType | null, items?: ObservedPalletItem[]) => {
    const expected = pallets.find((pallet) => pallet.qrCode === code)?.contents ?? [];
    const withIssue = difference !== null || hasItemDifference(expected, items);
    startTransition(async () => {
      const response = await confirmDeliveryPallet(orderId, code, difference, items);
      const next = deliveryFeedback(response, withIssue);
      setResult(response);
      setFeedback(next);
      // En el celular, una vibración confirma el resultado sin tener que mirar la pantalla.
      navigator.vibrate?.(feedbackVibration(next.tone));
      setPendingScan(null);
      setManualCode("");
      router.refresh();
    });
  }, [orderId, pallets, router]);

  return <div className="space-y-5">
    <div className="grid gap-5 lg:grid-cols-[minmax(0,360px)_1fr]">
      <ScanButton disabled={!canDeliver || isPending || isResolving || pallets.length === 0} busy={isPending}
        onClick={() => { setResult(null); setFeedback(null); setScannerOpen(true); }}
        label="Escanear pallet en la entrega" busyLabel="Registrando…" />
      <section className="panel panel-body" aria-label="Progreso de la entrega">
        <div className="flex items-start justify-between gap-3">
          <div><p className="label">Progreso de la entrega</p><p className="code mt-1 text-xs ink-3">Orden {orderCode ?? orderId.slice(0, 8).toUpperCase()}</p></div>
          <Badge tone={hasDiscrepancy ? "danger" : processed === pallets.length ? "success" : "warning"}>{processed} / {pallets.length}</Badge>
        </div>
        <OperationProgress completed={processed} total={pallets.length} label="pallets procesados" />
      </section>
    </div>

    {canDeliver && pallets.length > 0 && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); readCode(manualCode); }}>
      <label className="form-label">Código del pallet
        <input className="form-control mt-1" value={manualCode} maxLength={512} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={isPending || isResolving} onChange={(event) => setManualCode(event.target.value)} />
      </label>
      <button className="button-secondary" disabled={!manualCode.trim() || isPending || isResolving}>Consultar</button>
    </form>}
    {scanError && <InlineAlert variant="danger">No se pudo consultar el código. Intentá nuevamente.</InlineAlert>}
    {feedback && <ScanFeedback feedback={feedback} />}
    {!canDeliver && (status === "delivered" || status === "delivered_with_discrepancy"
      ? <InlineAlert variant={status === "delivered" ? "success" : "warning"}>{deliveryClosingSummary(pallets)} Logística ya puede verla{status === "delivered_with_discrepancy" ? ", con las incidencias registradas" : ""}.</InlineAlert>
      : <InlineAlert>La orden todavía no está en tránsito: depósito tiene que confirmar el despacho.</InlineAlert>)}
    {result?.pallet && <PalletScanDetails key={`${result.pallet.qrCode}:${result.outcome}`} qrCode={result.pallet.qrCode} />}

    {pallets.length === 0 ? <EmptyState title="Entrega sin pallets" description="No hay pallets esperados para procesar." /> :
      <ul className="operation-list">
        {pallets.map((pallet) => <li key={pallet.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
          <span aria-hidden="true" className={`check-dot ${pallet.deliveryOutcome === "delivered" ? "check-dot-done" : pallet.deliveryOutcome ? "check-dot-bad" : ""}`}>
            {pallet.deliveryOutcome === "delivered" ? <Check strokeWidth={2.5} /> : pallet.deliveryOutcome ? <TriangleAlert strokeWidth={2.25} /> : null}
          </span>
          <div className="min-w-0 flex-1">
            <p className="code break-all text-[13px] font-semibold text-[var(--ink)]">{pallet.qrCode}</p>
            <ul className="text-sm text-[var(--ink-3)]">{(pallet.contents ?? [pallet]).map((item, index) => <li key={index}>{item.productName} ({item.productSku}) · Lote {item.batchNumber} · {item.quantity ?? "—"} {item.unitOfMeasure}</li>)}</ul>
          </div>
          {pallet.deliveryOutcome ? <Badge tone={pallet.deliveryOutcome === "delivered" ? "success" : "danger"}>{pallet.deliveryOutcome === "delivered" ? "Entregado" : pallet.deliveryOutcome === "missing" ? "Faltante" : pallet.deliveryOutcome === "content_mismatch" ? "Diferencia por ítem" : "Dañado"}</Badge>
            : <button type="button" className="button-secondary button-sm" disabled={!canDeliver || isPending} onClick={() => submit(pallet.qrCode, "missing")}>Marcar faltante</button>}
        </li>)}
      </ul>}

    {scannerOpen && <QrScanner palletFormats disabled={isPending} onCancel={() => setScannerOpen(false)} onScan={readCode} />}
    <Modal open={Boolean(pendingCode)} onClose={() => setPendingScan(null)} title="Confirmar resultado" busy={isPending}
      description={expectedPallet ? "Confirmá la entrega del pallet o registralo como dañado." : "El código no pertenece a los pallets esperados. Registrá la diferencia."}
      actions={<button type="button" className="button-secondary" onClick={() => setPendingScan(null)} disabled={isPending}>Cancelar</button>}>
      <p className="break-all whitespace-pre-wrap font-mono text-sm font-semibold">{pendingCode}</p>
      {pendingCode && <PalletScanDetails key={pendingCode} qrCode={pendingScan?.canonical ?? pendingCode} />}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {expectedPallet ? <>
          <div className="sm:col-span-2"><ObservedContentForm key={pendingCode} pending={isPending}
            expected={(expectedPallet.contents ?? []).map((item) => ({ productSku: item.productSku, batchNumber: item.batchNumber, quantity: item.quantity }))}
            onConfirm={(items) => submit(expectedPallet.qrCode, damaged ? "damaged" : null, items)} label="Confirmar recepción por ítem" /></div>
          <label className="form-label sm:col-span-2"><input type="checkbox" className="form-check mr-2" disabled={isPending} checked={damaged} onChange={(event) => setDamaged(event.target.checked)} />El pallet tiene daños</label>
        </> : <>
          <button type="button" className="button-secondary" disabled={isPending} onClick={() => submit(pendingScan?.canonical ?? pendingCode!, "surplus")}>Sobrante</button>
          <button type="button" className="button-secondary" disabled={isPending} onClick={() => submit(pendingScan?.canonical ?? pendingCode!, "wrong_order")}>No corresponde</button>
        </>}
      </div>
    </Modal>
  </div>;
}
