"use client";

import { useCallback, useState, useTransition } from "react";
import { SearchableSelect } from "@/components/locations/searchable-select";
import { QrScanner } from "@/components/pallet-validation/qr-scanner";
import { InlineAlert } from "@/components/ui/design-system";
import { Modal } from "@/components/ui/modal";
import { associateExternalPalletCode, readExternalPalletCode } from "@/lib/scans/pallet-code-actions";
import { palletCodeFormats, type PalletCameraFormat } from "@/lib/scans/pallet-code-formats";
import type { Pallet } from "@/lib/types";

type Association = { code_value: string; symbology: string | null };

export function ExternalPalletCodeForm({ pallets }: { pallets: Pick<Pallet, "id" | "qrCode" | "productName">[] }) {
  const [open, setOpen] = useState(false);
  const [camera, setCamera] = useState(false);
  const [palletId, setPalletId] = useState("");
  const [association, setAssociation] = useState<Association | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [code, setCode] = useState("");
  const [format, setFormat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function selectPallet(id: string) {
    setPalletId(id);
    setAssociation(null);
    setLoaded(false);
    setCode("");
    setFormat("");
    setError(null);
    if (!id) return;
    startTransition(async () => {
      try {
        setAssociation(await readExternalPalletCode(id));
        setLoaded(true);
      } catch { setError("No se pudo consultar la asociación."); }
    });
  }

  const readCode = useCallback((value: string, symbology: PalletCameraFormat) => {
    setCode(value);
    setFormat(symbology);
    setCamera(false);
  }, []);

  function save() {
    if (pending || !loaded || association || !palletId || !code.trim()) return;
    setError(null);
    startTransition(async () => {
      try {
        const problem = await associateExternalPalletCode(palletId, code, format);
        setError(problem);
        if (!problem) setAssociation({ code_value: code, symbology: format || null });
      } catch { setError("No se pudo confirmar la asociación. Volvé a seleccionar el pallet para verificarla."); }
    });
  }

  return <>
    <button type="button" className="button-secondary" onClick={() => { selectPallet(""); setOpen(true); }}>
      Código físico del cliente
    </button>
    <Modal open={open && !camera} onClose={() => setOpen(false)} busy={pending} title="Código físico del cliente"
      description="Seleccioná el pallet interno y verificá que el código de la etiqueta identifique a ese pallet.">
      <form className="grid gap-4" onSubmit={(event) => event.preventDefault()}>
        <SearchableSelect label="Pallet de TrazFlow" placeholder="Seleccionar pallet" name="palletId" value={palletId}
          disabled={pending} options={pallets.map((pallet) => ({ value: pallet.id, label: `${pallet.qrCode} · ${pallet.productName}` }))}
          onChange={selectPallet} />
        {error && <InlineAlert variant="danger">{error}</InlineAlert>}
        {association ? <>
          <InlineAlert variant="success">Código asociado. Podés escanear la etiqueta del cliente para operar este pallet.</InlineAlert>
          <p className="break-all whitespace-pre-wrap font-mono">{association.code_value}</p>
          <p>{Object.entries(palletCodeFormats).find(([key]) => key === association.symbology)?.[1]
            ?? (association.symbology === "OTHER" ? "Otro formato" : "Formato desconocido")}</p>
        </> : loaded && <>
          <p>Sin código asociado</p>
          <label className="form-label">Valor de la etiqueta
            <input className="form-control mt-1" maxLength={512} required value={code} disabled={pending}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(event) => setCode(event.target.value)} />
          </label>
          <label className="form-label">Formato
            <select className="form-control mt-1" value={format} disabled={pending} onChange={(event) => setFormat(event.target.value)}>
              <option value="">Desconocido</option>
              {Object.entries(palletCodeFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              <option value="OTHER">Otro</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="button-secondary" disabled={pending} onClick={() => setCamera(true)}>Leer etiqueta</button>
            <button type="button" className="button-primary" disabled={pending || !code.trim()} onClick={save}>Vincular código</button>
          </div>
        </>}
      </form>
    </Modal>
    {camera && <QrScanner palletFormats title="Leer etiqueta del cliente" disabled={pending} onCancel={() => setCamera(false)} onScan={readCode} />}
  </>;
}
