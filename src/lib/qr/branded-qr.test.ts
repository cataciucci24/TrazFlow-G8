import {
  BinaryBitmap,
  EncodeHintType,
  HybridBinarizer,
  QRCodeDecoderErrorCorrectionLevel,
  QRCodeEncoder,
  QRCodeReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { describe, expect, it } from "vitest";

import { brandBadgeGeometry, QR_LABEL_KINDS, QR_LOGO_RATIO } from "./branded-qr";

const MODULE_PX = 8;
const QUIET_ZONE = 4;

/**
 * Dibuja el QR como lo hace el writer del navegador y le pinta encima el recuadro del logo con `brandBadgeGeometry`.
 * `badge` es el tono con el que se pinta el logo: blanco y negro son los dos casos extremos para el lector.
 */
function decodeWithBadge(value: string, level: typeof QRCodeDecoderErrorCorrectionLevel.H, badge: number | null): string {
  const hints = new Map([[EncodeHintType.ERROR_CORRECTION, level]]);
  const matrix = QRCodeEncoder.encode(value, level, hints).getMatrix();
  const modules = matrix.getWidth();
  const size = (modules + QUIET_ZONE * 2) * MODULE_PX;
  const pixels = new Uint8ClampedArray(size * size).fill(255);
  for (let y = 0; y < modules; y++) {
    for (let x = 0; x < modules; x++) {
      if (matrix.get(x, y) !== 1) continue;
      for (let dy = 0; dy < MODULE_PX; dy++) {
        const row = (QUIET_ZONE + y) * MODULE_PX + dy;
        pixels.fill(0, row * size + (QUIET_ZONE + x) * MODULE_PX, row * size + (QUIET_ZONE + x + 1) * MODULE_PX);
      }
    }
  }
  if (badge !== null) {
    const offset = QUIET_ZONE * MODULE_PX;
    const { backdrop, logo } = brandBadgeGeometry(offset, offset, modules * MODULE_PX);
    const paint = (square: { x: number; y: number; size: number }, tone: number) => {
      for (let y = Math.floor(square.y); y < Math.ceil(square.y + square.size); y++) {
        pixels.fill(tone, y * size + Math.floor(square.x), y * size + Math.ceil(square.x + square.size));
      }
    };
    paint(backdrop, 255);
    paint(logo, badge);
  }
  const source = new RGBLuminanceSource(pixels, size, size);
  return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
}

const PALLET = "PAL-3f9c2d1e-8b7a-4c6d-9e0f-1a2b3c4d5e6f";
const LOCATION = "TRZLOC:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6";

describe("QR con marca TrazFlow", () => {
  it("ubica el logo centrado y dentro del recuadro blanco", () => {
    const { backdrop, logo } = brandBadgeGeometry(10, 10, 200);
    expect(logo.size).toBeCloseTo(200 * QR_LOGO_RATIO);
    expect(logo.x + logo.size / 2).toBeCloseTo(110);
    expect(logo.y + logo.size / 2).toBeCloseTo(110);
    expect(backdrop.x).toBeLessThan(logo.x);
    expect(backdrop.x + backdrop.size).toBeGreaterThan(logo.x + logo.size);
    // El recuadro tapa bastante menos que el ~30% que recupera la corrección H.
    expect((backdrop.size / 200) ** 2).toBeLessThan(0.1);
  });

  it.each([
    ["pallet", PALLET],
    ["ubicación", LOCATION],
  ])("el QR de %s se sigue leyendo con el logo en el centro", (_kind, value) => {
    const H = QRCodeDecoderErrorCorrectionLevel.H;
    expect(decodeWithBadge(value, H, null)).toBe(value);
    expect(decodeWithBadge(value, H, 255)).toBe(value);
    expect(decodeWithBadge(value, H, 0)).toBe(value);
    expect(decodeWithBadge(value, H, 110)).toBe(value);
  });

  it("cada etiqueta tiene su franja", () => {
    expect(QR_LABEL_KINDS.pallet.text).toBe("PALLET");
    expect(QR_LABEL_KINDS.location.text).toBe("UBICACIÓN");
    expect(QR_LABEL_KINDS.pallet.background).not.toBe(QR_LABEL_KINDS.location.background);
  });
});
