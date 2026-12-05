import type { CSSProperties } from "react";

import { QR_BRAND_COLOR, QR_BRAND_ICON_PATHS, QR_LABEL_KINDS, type QrLabelKind } from "@/lib/qr/branded-qr";

/**
 * Franja superior de las etiquetas de TrazFlow: logo + nombre a la izquierda y el tipo de QR a la derecha
 * (PALLET en negro, UBICACIÓN en naranja). Usa estilos en línea a propósito: la etiqueta de ubicación se imprime
 * clonándola en una ventana nueva que no tiene el CSS de la app.
 */
export function QrLabelBand({ kind }: { kind: QrLabelKind }) {
  const { text, background } = QR_LABEL_KINDS[kind];
  const onBrand = background === QR_BRAND_COLOR;
  const band: CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75em",
    padding: "0.45em 0.75em",
    borderRadius: "0.4em",
    background,
    color: "#ffffff",
    fontFamily: "Arial, Helvetica, sans-serif",
    lineHeight: 1,
    printColorAdjust: "exact",
    WebkitPrintColorAdjust: "exact",
  };
  return (
    <div style={band} data-qr-kind={kind}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45em", fontWeight: 700, fontSize: "0.95em" }}>
        <svg viewBox="0 0 24 24" width="1.5em" height="1.5em" aria-hidden="true">
          <rect width="24" height="24" rx="5" fill={onBrand ? "#ffffff" : QR_BRAND_COLOR} />
          <g transform="translate(4.56 4.56) scale(0.62)" fill="none" stroke={onBrand ? QR_BRAND_COLOR : "#ffffff"} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            {QR_BRAND_ICON_PATHS.map((d) => <path key={d} d={d} />)}
          </g>
        </svg>
        TrazFlow
      </span>
      <span style={{ fontWeight: 800, fontSize: "1.1em", letterSpacing: "0.08em" }}>{text}</span>
    </div>
  );
}
