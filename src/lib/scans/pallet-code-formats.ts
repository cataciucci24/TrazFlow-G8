export const palletCodeFormats = {
  QR: "QR",
  CODE_128: "Code 128",
  PDF_417: "PDF417",
  EAN_13: "EAN-13",
  EAN_8: "EAN-8",
} as const;

export type PalletCameraFormat = keyof typeof palletCodeFormats;

export function validPalletCode(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 512 && !value.includes("\0");
}
