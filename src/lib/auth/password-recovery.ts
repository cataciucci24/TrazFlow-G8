/** Reglas y textos de la recuperación de contraseña (TRZ-31). Sin acceso a red. */

export const PASSWORD_MIN_LENGTH = 8;
/** Supabase rechaza contraseñas de más de 72 bytes (límite de bcrypt). */
const PASSWORD_MAX_BYTES = 72;

export const RECOVERY_SENT_MESSAGE =
  "Si existe una cuenta para ese correo, te llegará un código. Si no aparece en un minuto, revisá el correo no deseado o pedí otro.";
export const RECOVERY_NETWORK_MESSAGE = "No pudimos enviar el código. Revisá tu conexión e intentá nuevamente.";
export const CODE_NETWORK_MESSAGE = "No pudimos verificar el código. Revisá tu conexión e intentá nuevamente.";
export const PASSWORD_UNCERTAIN_MESSAGE = "No pudimos confirmar el cambio. Revisá tu conexión e intentá nuevamente con la misma contraseña.";
export const SESSION_LOST_MESSAGE = "La verificación ya no es válida. Pedí un código nuevo para continuar.";

type AuthFailure = { status?: number; code?: string };

const isOutage = ({ status }: AuthFailure) => !status || status >= 500;

/**
 * Devuelve null cuando hay que mostrar la respuesta genérica.
 * Supabase solo aplica la espera entre correos y las reglas de destinatario a
 * cuentas existentes: mostrar esos errores revelaría qué emails están registrados.
 */
export function recoveryRequestError(error: AuthFailure | null): string | null {
  if (!error) return null;
  if (error.code === "over_email_send_rate_limit") return null;
  if (error.status === 429) return "Se alcanzó un límite de solicitudes. Esperá un momento antes de intentarlo nuevamente.";
  if (isOutage(error)) return RECOVERY_NETWORK_MESSAGE;
  if (error.code === "validation_failed") return "Revisá el email e intentá nuevamente.";
  return null;
}

export function recoveryCodeError(error: AuthFailure): string {
  if (error.status === 429) return "Demasiados intentos. Esperá e intentá nuevamente.";
  if (isOutage(error)) return CODE_NETWORK_MESSAGE;
  return "No pudimos verificar el código. Revisalo o pedí uno nuevo si venció.";
}

/** Mismo mínimo que el registro. No se recorta: los espacios son parte de la contraseña. */
export function validateNewPassword(password: string, repeated: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return "La contraseña es demasiado larga.";
  if (password !== repeated) return "Las contraseñas no coinciden.";
  return null;
}

export type PasswordUpdateFailure = {
  message: string;
  /** El servidor pudo haber guardado el cambio aunque no llegó la respuesta. */
  uncertain?: boolean;
  /** Hay que volver a empezar con un código nuevo. */
  restart?: boolean;
  /** Falta completar el código de la aplicación autenticadora. */
  needsMfa?: boolean;
};

export function passwordUpdateError(error: AuthFailure): PasswordUpdateFailure {
  if (error.code === "insufficient_aal") return { message: "Completá la verificación en dos pasos para continuar.", needsMfa: true };
  if (error.code === "same_password") return { message: "Elegí una contraseña distinta de la anterior." };
  if (error.code === "weak_password") return { message: "La contraseña es muy débil. Elegí una más larga, que combine letras, números y símbolos." };
  if (error.status === 429) return { message: "Demasiados intentos. Esperá e intentá nuevamente." };
  if (error.status === 401 || error.status === 403 || error.status === 404 || ["session_not_found", "session_expired", "bad_jwt", "reauthentication_needed"].includes(error.code ?? "")) {
    return { message: SESSION_LOST_MESSAGE, restart: true };
  }
  if (isOutage(error)) return { message: PASSWORD_UNCERTAIN_MESSAGE, uncertain: true };
  return { message: "No pudimos cambiar la contraseña. Probá con otra o pedí un código nuevo." };
}

export type CloseSessionsResult = "closed" | "retry" | "unconfirmed";

/** Solo un resultado sin error confirma el cierre; con 401/403/404 el token ya no sirve para reintentar. */
export function closeSessionsResult(error: AuthFailure | null): CloseSessionsResult {
  if (!error) return "closed";
  return error.status === 401 || error.status === 403 || error.status === 404 ? "unconfirmed" : "retry";
}
