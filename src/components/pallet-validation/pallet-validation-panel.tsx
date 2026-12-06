"use client";

import { ObservedContentForm } from "@/components/pallets/observed-content-form";
import { PalletContentList } from "@/components/pallets/content-list";
import { Modal } from "@/components/ui/modal";
import type { ObservedPalletItem } from "@/lib/pallets/item-input";

import { Badge, EmptyState, InlineAlert, OperationProgress } from "@/components/ui/design-system";
import { ScanButton } from "@/components/ui/scan-button";

import { useCallback, useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";

import { resolvePalletScan } from "@/lib/scans/pallet-code-actions";
import { QrScanner } from "@/components/pallet-validation/qr-scanner";
import { PalletScanDetails } from "@/components/pallets/pallet-scan-details";
import { validatePallet } from "@/lib/pallet-validation/actions";
import { latestScans } from "@/lib/pallet-validation/scan-history";
import { sortByLocation } from "@/lib/locations/format";
import { ValidationLocation } from "@/components/locations/validation-location";
import type { WarehouseLayout } from "@/lib/warehouses/layout";
import type {
  OrderDispatchDiscrepancy,
  OrderPalletValidation,
  PalletValidationResult,
} from "@/lib/pallet-validation/types";
import type { ScanHistoryItem } from "@/lib/scans/queries";

type PendingOrder = "location" | "original";

/** Fila de un pallet de la orden: código, producto y dónde buscarlo (TRZ-105). */
function PalletRow({ pallet, layouts }: { pallet: OrderPalletValidation; layouts: Record<string, WarehouseLayout> }) {
  return (
    <li className="flex gap-3 py-3 text-sm">
      <span aria-hidden="true" className={`check-dot ${pallet.validatedAt ? "check-dot-done" : ""}`}>
        {pallet.validatedAt ? <Check strokeWidth={2.5} /> : null}
      </span>
      <div className="min-w-0 flex-1">
        <p className="code break-all text-[13px] font-semibold text-[var(--ink)]">{pallet.qrCode}</p>
        {pallet.contents && pallet.contents.length > 1 && <PalletContentList items={pallet.contents} />}
        <p className="text-[var(--ink-3)]">
          {pallet.productName} ({pallet.productSku}) · Lote {pallet.batchNumber}
        </p>
        <ValidationLocation location={pallet.location} layouts={layouts} />
      </div>
      <span className="shrink-0">
        <Badge tone={pallet.validatedAt ? "success" : "neutral"}>{pallet.validatedAt ? "Validado" : "Pendiente"}</Badge>
      </span>
    </li>
  );
}

type PalletValidationPanelProps = {
  orderId: string;
  /** Número de la orden para mostrar (el del ERP si vino de ahí); sin valor, el comienzo del id. */
  orderCode?: string;
  layouts: Record<string, WarehouseLayout>;
  pallets: OrderPalletValidation[];
  dispatchDiscrepancies: OrderDispatchDiscrepancy[];
  initialScanHistory: ScanHistoryItem[];
};

export function PalletValidationPanel({
  orderId,
  orderCode,
  layouts,
  pallets,
  dispatchDiscrepancies,
  initialScanHistory,
}: PalletValidationPanelProps) {
  const [observing, setObserving] = useState<OrderPalletValidation | null>(null);
  const scanLocked = useRef(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [result, setResult] = useState<PalletValidationResult | null>(null);
  const [scannedCode, setScannedCode] = useState<string | null>(null);
  const [scanHistory, setScanHistory] = useState<{ code: string; message: string; success: boolean }[]>([]);

  const [incorrectPallets, setIncorrectPallets] = useState<string[]>(
    Array.from(
      new Set(
        dispatchDiscrepancies
          .filter((discrepancy) => discrepancy.type === "wrong_order")
          .map((discrepancy) => discrepancy.qrCode),
      ),
    ),
  );

  const [isPending, startTransition] = useTransition();
  const [pendingOrder, setPendingOrder] = useState<PendingOrder>("location");

  const validatedCount = pallets.filter((pallet) => pallet.validatedAt).length;
  const missingPallets = pallets.filter((pallet) => !pallet.validatedAt);
  const validatedPallets = pallets.filter((pallet) => pallet.validatedAt);
  // Por defecto, en el orden en que conviene recorrer el depósito; "original" deja el de la consulta.
  const sortedMissingPallets = pendingOrder === "location" ? sortByLocation(missingPallets) : missingPallets;
  const history = latestScans(scanHistory, initialScanHistory, new Set(missingPallets.map((pallet) => pallet.qrCode)));

  const handleScan = useCallback(
    (qrCode: string, items?: ObservedPalletItem[]) => {
      const expected = pallets.find((pallet) => pallet.qrCode === qrCode && qrCode === qrCode.trim());
      if (items === undefined && expected?.contents?.length) { setObserving(expected); setIsScannerOpen(false); return; }
      if (scanLocked.current) return;
      scanLocked.current = true;
      setSubmissionError(null);
      setResult(null);
      setScannedCode(null);
      startTransition(async () => {
        try {
          const identity = !expected && items === undefined ? await resolvePalletScan(qrCode) : null;
          const matched = identity && pallets.find((pallet) => pallet.id === identity.id);
          if (matched?.contents?.length) {
            setObserving(matched);
            return;
          }

          const validationResult = await validatePallet(orderId, identity?.qrCode ?? qrCode, items);
          const canonical = validationResult.pallet?.qrCode ?? identity?.qrCode ?? qrCode;

          setResult(validationResult);
          setObserving(null);
          setScannedCode(canonical);
          setScanHistory((current) => [{
            code: canonical,
            message: validationResult.message,
            success: validationResult.outcome === "validated" || validationResult.outcome === "already_validated",
          }, ...current]);

          if (validationResult.outcome === "wrong_order") {
            setIncorrectPallets((current) =>
              current.includes(canonical) ? current : [...current, canonical],
            );
          }

          if (validationResult.outcome === "validated" || validationResult.outcome === "already_validated") setManualCode("");
        } catch {
          setSubmissionError("No se pudo validar el pallet. Revisá tu conexión e intentá nuevamente.");
        } finally {
          scanLocked.current = false;
          setIsScannerOpen(false);
        }
      });
    },
    [orderId, pallets],
  );

  const handleCameraScan = useCallback((value: string) => handleScan(value), [handleScan]);

  const isSuccess = result?.outcome === "validated";
  const isDuplicate = result?.outcome === "already_validated";

  const handleManualSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!manualCode.trim() || isPending) return;
    handleScan(manualCode);
  };

  return (
    <div className="list-content space-y-5">
      {dispatchDiscrepancies.some((item) => item.type === "content_mismatch") && <InlineAlert variant="danger">Hay diferencias por ítem pendientes de corregir. Compará producto, lote y cantidad, y volvé a validar el pallet.</InlineAlert>}
      <Modal open={Boolean(observing)} onClose={() => { if (!isPending) setObserving(null); }} title="Validar contenido del pallet" busy={isPending}>
        {observing && <><p className="font-mono">{observing.qrCode}</p><PalletContentList items={observing.contents ?? []} />
          <ObservedContentForm key={observing.id} pending={isPending} expected={(observing.contents ?? []).map((item) => ({ productSku: item.productSku, batchNumber: item.batchNumber, quantity: item.quantity }))}
            onConfirm={(items) => handleScan(observing.qrCode, items)} /></>}
      </Modal>
      <div className="grid gap-8 lg:grid-cols-[350px_minmax(0,1fr)]">
        <div className="space-y-3">
          <ScanButton
          disabled={isPending || pallets.length === 0} busy={isPending}
          onClick={() => {
            setResult(null);
            setIsScannerOpen(true);
          }}
          accessibleLabel="Abrir cámara para escanear QR"
          label="Tocá para escanear el QR" busyLabel="Validando…"
          />
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <label className="sr-only" htmlFor="manual-pallet-code">Código del pallet</label>
            <input id="manual-pallet-code" name="qrCode" value={manualCode} onChange={(event) => setManualCode(event.target.value)} disabled={isPending || pallets.length === 0} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" placeholder="PAL-XXXX" className="form-control min-w-0 flex-1 font-mono" />
            <button type="submit" disabled={isPending || !manualCode.trim() || pallets.length === 0} aria-busy={isPending} className="button-primary">{isPending ? "Validando…" : "Validar"}</button>
          </form>
        </div>
        <section className="panel panel-body" aria-labelledby="load-progress-title">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="load-progress-title" className="label">Avance de la carga</h2>
            <p className="value text-xl">{validatedCount}<span className="ink-3 font-[family-name:var(--font-ui)] text-xs font-medium"> / {pallets.length}</span></p>
          </div>
          <OperationProgress completed={validatedCount} total={pallets.length} label="pallets confirmados" />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="code text-xs ink-3">Orden {orderCode ?? orderId.slice(0, 8).toUpperCase()}</span>
            <Badge tone={missingPallets.length === 0 ? "success" : "warning"}>{missingPallets.length === 0 ? "Carga completa" : `${missingPallets.length} ${missingPallets.length === 1 ? "pendiente" : "pendientes"}`}</Badge>
          </div>
        </section>
      </div>

      {submissionError && <InlineAlert variant="danger">{submissionError}</InlineAlert>}
      {scannedCode && <PalletScanDetails key={scannedCode} qrCode={scannedCode} />}
      {result && (
        <InlineAlert variant={isSuccess ? "success" : isDuplicate ? "warning" : "danger"}>
          <p className="font-medium">{result.message}</p>
        </InlineAlert>
      )}

      {pallets.length > 0 && missingPallets.length === 0 && incorrectPallets.length === 0 && (
        <InlineAlert variant="success" announce={false}>
          <p className="font-medium text-[var(--success)]">
            Carga sin inconsistencias
          </p>
          <p className="mt-1 text-sm text-[var(--success)]">
            Todos los pallets asociados a la orden fueron validados correctamente.
          </p>
        </InlineAlert>
      )}

      {incorrectPallets.length > 0 && (
        <InlineAlert variant="warning" announce={false}>
          <p className="font-medium text-[var(--caution)]">
            Inconsistencias detectadas
          </p>
          <p className="mt-3 text-sm font-medium text-[var(--caution)]">
            Pallets incorrectos:
          </p>
          <ul className="mt-1 list-disc pl-5 text-sm text-[var(--caution)]">
            {incorrectPallets.map((qrCode) => (
              <li key={qrCode}>{qrCode}</li>
            ))}
          </ul>
        </InlineAlert>
      )}

      {pallets.length === 0 ? (
        <EmptyState title="Orden sin pallets" description="Los pallets asociados a esta orden aparecerán acá cuando estén disponibles para operar." />
      ) : (
        <div className="space-y-5">
          {missingPallets.length > 0 && (
            <section aria-labelledby="pending-pallets-title" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="pending-pallets-title" className="label">Pendientes de escanear ({missingPallets.length})</h3>
                <div role="group" aria-label="Ordenar pendientes" className="seg">
                  {([["location", "Por ubicación"], ["original", "Orden original"]] as const).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={pendingOrder === value} onClick={() => setPendingOrder(value)}
                      className="seg-item">
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="operation-list">
                {sortedMissingPallets.map((pallet) => <PalletRow key={pallet.id} pallet={pallet} layouts={layouts} />)}
              </ul>
            </section>
          )}
          {validatedPallets.length > 0 && (
            <section aria-labelledby="validated-pallets-title" className="space-y-3">
              <h3 id="validated-pallets-title" className="label">Validados ({validatedPallets.length})</h3>
              <ul className="operation-list">
              {validatedPallets.map((pallet) => <PalletRow key={pallet.id} pallet={pallet} layouts={layouts} />)}
              </ul>
            </section>
          )}
        </div>
      )}

      <section className="panel" aria-labelledby="scan-history-title">
        {/* Un renglón por código: el escaneo más reciente (scan-history.ts). */}
        <div className="panel-head">
          <div>
            <h3 id="scan-history-title" className="panel-title">Historial de escaneos ({history.length})</h3>
            <p className="meta mt-0.5">El más reciente arriba.</p>
          </div>
        </div>
        {history.length === 0 ? <EmptyState title="Sin escaneos registrados" description="El historial se completará al escanear o validar pallets de esta orden." /> : <ul className="list px-[0.9375rem]">{history.map((scan) => <li key={scan.key} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-[13px]"><span aria-hidden="true" className={`dot ${scan.tone === "success" ? "dot-ok" : scan.tone === "warning" ? "dot-warn" : "dot-bad"}`} /><span className="code min-w-0 break-all font-semibold">{scan.code}</span><span className={`meta ml-auto ${scan.tone === "success" ? "" : scan.tone === "warning" ? "text-[var(--caution)]" : "text-[var(--critical)]"}`}>{scan.message}</span></li>)}</ul>}
      </section>

      {isScannerOpen && (
        <QrScanner
          disabled={isPending}
          onCancel={() => setIsScannerOpen(false)}
          palletFormats
          onScan={handleCameraScan}
        />
      )}
    </div>
  );
}
