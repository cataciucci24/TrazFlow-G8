/**
 * QR con la marca de TrazFlow en el centro, para las etiquetas que se pegan en el depósito (pallets y ubicaciones).
 *
 * En un depósito conviven muchos QR (proveedores, otros sistemas). El logo identifica los nuestros y la franja de la
 * etiqueta (`QR_LABEL_KINDS`) dice qué es cada uno. Para que el logo no rompa la lectura, el QR se genera con
 * corrección de errores H (~30% de tolerancia) en lugar de la L por defecto (~7%), y el logo tapa bastante menos que
 * eso. `branded-qr.test.ts` verifica con el lector de zxing que el código se sigue leyendo.
 *
 * Seguro para el cliente: sin entorno ni red. La generación del SVG necesita `document`.
 */

export const QR_BRAND_COLOR = "#c45100";
export const QR_INK_COLOR = "#1c1917";

/** Ancho del logo respecto del ancho del código (sin la zona silenciosa). */
export const QR_LOGO_RATIO = 0.2;

/** Franja de cada etiqueta: el tipo de QR se lee antes de escanearlo. */
export const QR_LABEL_KINDS = {
  pallet: { text: "PALLET", background: QR_INK_COLOR },
  location: { text: "UBICACIÓN", background: QR_BRAND_COLOR },
} as const;

export type QrLabelKind = keyof typeof QR_LABEL_KINDS;

/** Trazos del ícono de caja de TrazFlow (los mismos que `BrandMark`), en un viewBox de 24×24. */
export const QR_BRAND_ICON_PATHS = [
  "m3.5 7.5 8.5-4 8.5 4-8.5 4-8.5-4Z",
  "M3.5 7.5v9l8.5 4 8.5-4v-9M12 11.5v9",
  "m7.5 5.6 8.5 4",
] as const;

export type Square = { x: number; y: number; size: number; radius: number };

/**
 * Dónde va el logo: un recuadro blanco (`backdrop`) y encima el cuadrado naranja (`logo`), centrados sobre el código.
 * `codeX`/`codeY`/`codeSize` son el área del código sin la zona silenciosa, en las coordenadas del SVG.
 */
export function brandBadgeGeometry(codeX: number, codeY: number, codeSize: number): { backdrop: Square; logo: Square } {
  const logoSize = codeSize * QR_LOGO_RATIO;
  const padding = codeSize * 0.025;
  const backdropSize = logoSize + padding * 2;
  const center = { x: codeX + codeSize / 2, y: codeY + codeSize / 2 };
  return {
    backdrop: { x: center.x - backdropSize / 2, y: center.y - backdropSize / 2, size: backdropSize, radius: padding + logoSize * 0.21 },
    logo: { x: center.x - logoSize / 2, y: center.y - logoSize / 2, size: logoSize, radius: logoSize * 0.21 },
  };
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** Genera el QR (corrección H) como SVG con el logo de TrazFlow en el centro. */
export async function renderBrandedQr(value: string, size: number, ariaLabel: string): Promise<SVGSVGElement> {
  const [{ BrowserQRCodeSvgWriter }, { EncodeHintType, QRCodeDecoderErrorCorrectionLevel }] = await Promise.all([
    import("@zxing/browser"),
    import("@zxing/library"),
  ]);
  const hints = new Map([[EncodeHintType.ERROR_CORRECTION, QRCodeDecoderErrorCorrectionLevel.H]]);
  const svg = new BrowserQRCodeSvgWriter().write(value, size, size, hints);

  // Área real del código: el writer lo centra y agrega la zona silenciosa alrededor.
  const modules = Array.from(svg.querySelectorAll("rect"));
  const xs = modules.map((rect) => Number(rect.getAttribute("x")));
  const ys = modules.map((rect) => Number(rect.getAttribute("y")));
  const moduleSize = Number(modules[0]?.getAttribute("width") ?? 0);
  const codeX = Math.min(...xs);
  const codeY = Math.min(...ys);
  const codeSize = Math.max(...xs) + moduleSize - codeX;

  const { backdrop, logo } = brandBadgeGeometry(codeX, codeY, codeSize);
  svg.append(
    roundedRect(backdrop, "#ffffff"),
    roundedRect(logo, QR_BRAND_COLOR),
    brandIcon(logo),
  );
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", ariaLabel);
  return svg;
}

function roundedRect(square: Square, fill: string): SVGRectElement {
  const rect = document.createElementNS(SVG_NS, "rect");
  rect.setAttribute("x", String(square.x));
  rect.setAttribute("y", String(square.y));
  rect.setAttribute("width", String(square.size));
  rect.setAttribute("height", String(square.size));
  rect.setAttribute("rx", String(square.radius));
  rect.setAttribute("fill", fill);
  return rect;
}

function brandIcon(logo: Square): SVGGElement {
  const group = document.createElementNS(SVG_NS, "g");
  const scale = (logo.size * 0.62) / 24;
  const offset = logo.size * 0.19;
  group.setAttribute("transform", `translate(${logo.x + offset} ${logo.y + offset}) scale(${scale})`);
  group.setAttribute("fill", "none");
  group.setAttribute("stroke", "#ffffff");
  group.setAttribute("stroke-width", "2.3");
  group.setAttribute("stroke-linecap", "round");
  group.setAttribute("stroke-linejoin", "round");
  for (const d of QR_BRAND_ICON_PATHS) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    group.append(path);
  }
  return group;
}
