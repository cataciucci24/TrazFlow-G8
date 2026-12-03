import { describe, expect, it } from "vitest";
import {
  closeSessionsResult, passwordUpdateError, recoveryCodeError, recoveryRequestError, validateNewPassword,
} from "./password-recovery";

describe("validateNewPassword", () => {
  it("exige ocho caracteres", () => {
    expect(validateNewPassword("1234567", "1234567")).toContain("al menos 8");
    expect(validateNewPassword("12345678", "12345678")).toBeNull();
  });
  it("exige que coincidan, sin recortar espacios", () => {
    expect(validateNewPassword("12345678", "12345679")).toContain("no coinciden");
    expect(validateNewPassword("12345678 ", "12345678")).toContain("no coinciden");
  });
  it("rechaza más de 72 bytes", () => {
    expect(validateNewPassword("a".repeat(72), "a".repeat(72))).toBeNull();
    expect(validateNewPassword("ñ".repeat(37), "ñ".repeat(37))).toContain("demasiado larga");
  });
});

describe("recoveryRequestError", () => {
  it.each([
    null,
    { status: 429, code: "over_email_send_rate_limit" },
    { status: 400, code: "email_address_not_authorized" },
    { status: 400, code: "user_not_found" },
  ])("da la respuesta genérica para %j", error => expect(recoveryRequestError(error)).toBeNull());
  it("informa el límite por origen, la caída y el email inválido", () => {
    expect(recoveryRequestError({ status: 429, code: "over_request_rate_limit" })).toContain("límite");
    expect(recoveryRequestError({ status: 0 })).toContain("conexión");
    expect(recoveryRequestError({ status: 503 })).toContain("conexión");
    expect(recoveryRequestError({})).toContain("conexión");
    expect(recoveryRequestError({ status: 400, code: "validation_failed" })).toContain("email");
  });
});

describe("recoveryCodeError", () => {
  it("no distingue un código incorrecto de uno vencido", () => {
    expect(recoveryCodeError({ status: 403, code: "otp_expired" })).toBe(recoveryCodeError({ status: 400, code: "user_not_found" }));
  });
  it("informa límite y conexión", () => {
    expect(recoveryCodeError({ status: 429 })).toContain("Demasiados");
    expect(recoveryCodeError({ status: 0 })).toContain("conexión");
  });
});

describe("passwordUpdateError", () => {
  it("traduce contraseña repetida y débil", () => {
    expect(passwordUpdateError({ status: 422, code: "same_password" }).message).toContain("distinta");
    expect(passwordUpdateError({ status: 422, code: "weak_password" }).message).toContain("débil");
  });
  it("pide el segundo factor si falta", () => {
    expect(passwordUpdateError({ status: 401, code: "insufficient_aal" })).toMatchObject({ needsMfa: true });
  });
  it.each([{ status: 401 }, { status: 403, code: "session_not_found" }, { status: 400, code: "reauthentication_needed" }])(
    "reinicia si la sesión no sirve: %j", error => expect(passwordUpdateError(error).restart).toBe(true));
  it("marca como incierto un corte de red o del servidor", () => {
    expect(passwordUpdateError({ status: 0 }).uncertain).toBe(true);
    expect(passwordUpdateError({ status: 504 }).uncertain).toBe(true);
    expect(passwordUpdateError({ status: 429 }).uncertain).toBeUndefined();
    expect(passwordUpdateError({ status: 422 }).uncertain).toBeUndefined();
  });
});

describe("closeSessionsResult", () => {
  it("solo confirma el cierre sin error", () => {
    expect(closeSessionsResult(null)).toBe("closed");
    expect(closeSessionsResult({ status: 0 })).toBe("retry");
    expect(closeSessionsResult({ status: 500 })).toBe("retry");
    expect(closeSessionsResult({ status: 429 })).toBe("retry");
    for (const status of [401, 403, 404]) expect(closeSessionsResult({ status })).toBe("unconfirmed");
  });
});
