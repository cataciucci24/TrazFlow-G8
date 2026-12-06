"use client";

import { useEffect, useState } from "react";
import { getPalletScanDetails } from "@/lib/scans/actions";
import { scanActionLabel, scanRoleLabel, type PalletScanResult } from "@/lib/scans/types";

const dateFormatter = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires",
});

/** Montar con key al cambiar de pallet/operación para descartar respuestas viejas. */
export function PalletScanDetails({ qrCode }: { qrCode: string }) {
  const [result, setResult] = useState<PalletScanResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getPalletScanDetails(qrCode).then(
      (response) => { if (active) setResult(response); },
      () => { if (active) setResult({ pallet: null, error: "No se pudo consultar la ficha del pallet. Revisá tu conexión." }); },
    );
    return () => { active = false; };
  }, [qrCode, attempt]);

  const pallet = result?.pallet;
  return <section aria-label="Ficha del pallet escaneado" aria-live="polite" aria-busy={!result} className="surface min-w-0 space-y-3 p-4 text-sm">
    <h3 className="break-all font-mono font-semibold">Pallet {qrCode}</h3>
    {!result && <p>Cargando ficha del pallet…</p>}
    {result?.error && <div role="alert" className="space-y-2">
      <p>{result.error}</p>
      <button type="button" className="button-secondary button-sm" onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>Reintentar consulta</button>
    </div>}
    {pallet && <>
      {pallet.qr_code !== qrCode && <p className="break-all">Código TrazFlow <span className="font-mono">{pallet.qr_code}</span></p>}
      {pallet.items && <ul className="space-y-1" aria-label="Contenido del pallet mixto">{pallet.items.map((item, index) => <li key={index}>{item.product_name} ({item.product_sku}) · Lote {item.batch_number} · {item.quantity ?? "—"} {item.unit_of_measure}</li>)}</ul>}
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><dt className="text-[var(--ink-3)]">Producto</dt><dd className="break-words font-medium">{pallet.product_name} ({pallet.product_sku})</dd></div>
        <div className="min-w-0"><dt className="text-[var(--ink-3)]">Lote</dt><dd className="break-all font-medium">{pallet.batch_number}</dd></div>
        <div><dt className="text-[var(--ink-3)]">Cantidad</dt><dd className="font-medium">{pallet.quantity === null ? "Sin cantidad registrada" : `${Number(pallet.quantity).toLocaleString("es-AR")} ${pallet.unit_of_measure}`}</dd></div>
        <div className="min-w-0"><dt className="text-[var(--ink-3)]">Ubicación actual</dt><dd className="break-words font-medium">{pallet.physical_location || "Sin ubicación"}</dd></div>
      </dl>
      <div className="border-t border-[var(--line)] pt-3">
        <p className="font-semibold">Última acción</p>
        {pallet.last_event_type ? <div className="mt-1 space-y-1">
          <p>{scanActionLabel(pallet.last_event_type)}</p>
          <p className="break-words">{pallet.actor_name ?? "Persona no disponible"} · {scanRoleLabel(pallet.actor_role)}</p>
          {pallet.last_event_at && <time dateTime={pallet.last_event_at}>{dateFormatter.format(new Date(pallet.last_event_at))}</time>}
        </div> : <p className="mt-1 text-[var(--ink-3)]">Sin movimientos registrados</p>}
      </div>
    </>}
  </section>;
}
