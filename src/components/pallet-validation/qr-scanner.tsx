"use client";

import { InlineAlert, LoadingState } from "@/components/ui/design-system";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { palletCodeFormats, type PalletCameraFormat } from "@/lib/scans/pallet-code-formats";
import type { IScannerControls } from "@zxing/browser";

type QrScannerProps = {
  title?: string;
  description?: string;
  disabled: boolean;
  onCancel: () => void;
  palletFormats?: boolean;
  onScan: (value: string, format: PalletCameraFormat) => void;
};

export function QrScanner({ disabled, onCancel, onScan, palletFormats = false, title = "Escanear pallet", description = "Apuntá la cámara al código QR adherido al pallet." }: QrScannerProps) {
  const [format, setFormat] = useState<PalletCameraFormat>("QR");
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const readLockedRef = useRef(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function startScanner() {
      try {
        const { BrowserQRCodeReader, BrowserMultiFormatReader } = await import("@zxing/browser");
        if (!active || !videoRef.current) return;

        const options = { delayBetweenScanAttempts: 250 };
        const reader = format === "QR"
          ? new BrowserQRCodeReader(undefined, options)
          : new BrowserMultiFormatReader(new Map(), options);
        if (reader instanceof BrowserMultiFormatReader && format !== "QR") {
          const { BarcodeFormat } = await import("@zxing/library");
          if (!active) return;
          reader.possibleFormats = [BarcodeFormat[format]];
        }
        const scannerControls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } } },
          videoRef.current,
          (result, _error, controls) => {
            if (!active || !result || readLockedRef.current) return;

            readLockedRef.current = true;
            controls.stop();
            onScan(result.getText(), format);
          },
        );
        if (!active) scannerControls.stop();
        else { controlsRef.current = scannerControls; setCameraReady(true); }
      } catch {
        if (active) setCameraError("No se pudo acceder a la cámara.");
      }
    }

    void startScanner();

    return () => {
      active = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [format, onScan]);

  function closeScanner() {
    controlsRef.current?.stop();
    onCancel();
  }

  return (
    <Modal open onClose={closeScanner} title={title}
      description={palletFormats ? "Apuntá la cámara a la etiqueta física del pallet." : description}
      busy={disabled}
      actions={<button type="button" disabled={disabled} onClick={closeScanner} className="button-secondary">
        {disabled ? "Validando..." : "Cancelar"}
      </button>}>
        {palletFormats && <label className="form-label mb-3 block">
          Formato de la etiqueta
          <select className="form-control mt-1" value={format} disabled={disabled} onChange={(event) => {
            setCameraReady(false);
            setCameraError(null);
            readLockedRef.current = false;
            setFormat(event.target.value as PalletCameraFormat);
          }}>
            {Object.entries(palletCodeFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        {cameraError ? (
          <InlineAlert variant="danger">{cameraError} Revisá los permisos del navegador e intentá nuevamente.</InlineAlert>
        ) : (
          <div className="space-y-3">
            {!cameraReady && <LoadingState label="Iniciando cámara…" />}
            <div className="overflow-hidden rounded-md bg-black">
            <video
              ref={videoRef}
              muted
              playsInline
              className="scanner-video aspect-square w-full object-cover"
            />
            </div>
          </div>
        )}

    </Modal>
  );
}
