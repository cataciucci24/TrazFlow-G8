/** Solicitudes en total por cuenta (la primera y dos reenvíos). Mantener igual a resubmit_access_request. */
export const MAX_ACCESS_REQUESTS = 3;

/** Cada rechazo consumió una solicitud. */
export function resubmissionsLeft(rejections: number): number {
  return Math.max(0, MAX_ACCESS_REQUESTS - rejections);
}

export const resubmitErrorMessages = {
  "invalid-selection": "Ingresá un nombre válido y elegí una empresa y un rol disponibles.",
  "resubmit-failed": "No pudimos enviar la nueva solicitud. Intentá nuevamente.",
} as const;

export type ResubmitError = keyof typeof resubmitErrorMessages;

/**
 * Códigos de resubmit_access_request. Con P7401 (ya no está rechazada, por ejemplo un doble envío),
 * P7402 (ya tiene perfil) y P7403 (límite), /access-status muestra la situación real.
 */
export function resubmitDestination(code: string | undefined): "status" | ResubmitError {
  if (code === undefined || code === "P7401" || code === "P7402" || code === "P7403") return "status";
  return code === "P7404" ? "invalid-selection" : "resubmit-failed";
}
