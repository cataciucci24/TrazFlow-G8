import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

const API = "http://127.0.0.1:54321";
const noPersist = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(API, process.env.TRZ_LOCAL_SERVICE_KEY!, noPersist);
const anon = () => createClient(API, process.env.TRZ_LOCAL_ANON_KEY!, noPersist);
// Sin esta cabecera, el cliente de Supabase ignora el código de error de la respuesta simulada.
const apiVersion = { "X-Supabase-Api-Version": "2024-01-01", "Access-Control-Expose-Headers": "X-Supabase-Api-Version", "Access-Control-Allow-Origin": "*" };
const newPassword = () => randomBytes(18).toString("hex");
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function totp(secret: string) {
  let buffer = 0, bits = 0; const bytes: number[] = [];
  for (const c of secret.toUpperCase().replace(/=+$/, "")) {
    const value = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
    if (value < 0) throw new Error("Secreto inválido");
    buffer = (buffer << 5) | value; bits += 5;
    if (bits >= 8) { bytes.push((buffer >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = createHmac("sha1", Buffer.from(bytes)).update(counter).digest(); const offset = hash[19] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
}

async function readCode(email: string, previousIds: string[] = []) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const list = await response.json() as { messages?: { ID: string }[] };
    const message = list.messages?.find(item => !previousIds.includes(item.ID));
    if (message) {
      const detail = await (await fetch(`http://127.0.0.1:54324/api/v1/message/${message.ID}`)).json() as { HTML?: string; Text?: string };
      const match = (detail.HTML ?? detail.Text ?? "").match(/<strong>(\d{6})<\/strong>/);
      if (match) return { id: message.ID, code: match[1] };
    }
    await wait(300);
  }
  throw new Error("No llegó el correo de prueba a Mailpit");
}

async function requestCode(page: Page, email: string) {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "¿Olvidaste tu contraseña?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.locator("#recovery-email").fill(email);
  await page.getByRole("button", { name: "Enviar código" }).click();
  await expect(page.getByRole("status")).toContainText("Si existe una cuenta");
}

async function submitCode(page: Page, code: string) {
  await page.locator("#recovery-code").fill(code);
  await page.getByRole("button", { name: "Continuar" }).click();
}

async function submitPassword(page: Page, password: string, repeated = password) {
  await page.locator("#new-password").fill(password);
  await page.locator("#repeat-password").fill(repeated);
  await page.getByRole("button", { name: "Cambiar contraseña" }).click();
}

/** Usuario temporal sin perfil. Los errores no incluyen códigos ni contraseñas. */
async function withUser(run: (user: { email: string; password: string }, stage: (name: string) => void) => Promise<void>) {
  const email = `trz31-e2e-${randomUUID()}@example.invalid`;
  const password = newPassword();
  let stage = "preparación";
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error("No se pudo crear usuario");
  try { await run({ email, password }, name => { stage = name; }); }
  catch { throw new Error(`Falló la recuperación de contraseña en la etapa: ${stage}.`); }
  finally { if ((await admin.auth.admin.deleteUser(created.data.user.id)).error) throw new Error("Falló limpieza de usuario"); }
}

test("cambia la contraseña y cierra las otras sesiones", async ({ page }) => {
  await withUser(async ({ email, password }, stage) => {
    const other = anon();
    if ((await other.auth.signInWithPassword({ email, password })).error) throw new Error("login inicial");
    stage("solicitud");
    await requestCode(page, email);
    const first = await readCode(email);
    stage("código incorrecto");
    await submitCode(page, first.code === "000001" ? "000002" : "000001");
    await expect(page.getByText("No pudimos verificar el código.", { exact: false })).toBeVisible();
    stage("reenvío");
    await wait(1200);
    await page.getByRole("button", { name: "Pedir otro código" }).click();
    const latest = await readCode(email, [first.id]);
    await expect(page.locator("#recovery-code")).toHaveValue("");
    stage("código válido");
    await submitCode(page, latest.code);
    await expect(page.locator("#new-password")).toBeVisible();
    stage("código reutilizado");
    if (!(await anon().auth.verifyOtp({ email, token: latest.code, type: "recovery" })).error) throw new Error("reutilizado");
    stage("validación");
    await submitPassword(page, "1234567");
    await expect(page.getByText("al menos 8 caracteres", { exact: false })).toBeVisible();
    await submitPassword(page, "12345678", "12345679");
    await expect(page.getByText("no coinciden", { exact: false })).toBeVisible();
    stage("contraseña anterior");
    await submitPassword(page, password);
    await expect(page.getByText("distinta de la anterior", { exact: false })).toBeVisible();
    stage("cambio");
    const changed = newPassword();
    await submitPassword(page, changed);
    await expect(page).toHaveURL(/\/login\?password-reset=1$/);
    await expect(page.getByText("Contraseña cambiada.", { exact: false })).toBeVisible();
    stage("otra sesión cerrada");
    if (!(await other.auth.refreshSession()).error) throw new Error("sesión abierta");
    stage("sesión propia cerrada");
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?next=/);
    stage("contraseña vieja");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page.getByText("no son correctos", { exact: false })).toBeVisible();
    stage("contraseña nueva");
    await page.locator("#password").fill(changed);
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
  });
});

test("pide TOTP antes de cambiar la contraseña", async ({ page }) => {
  await withUser(async ({ email, password }, stage) => {
    const owner = anon();
    if ((await owner.auth.signInWithPassword({ email, password })).error) throw new Error("login");
    const enrolled = await owner.auth.mfa.enroll({ factorType: "totp" });
    if (enrolled.error) throw new Error("enroll");
    const { id: factorId, totp: { secret } } = enrolled.data;
    stage("activación TOTP");
    if ((await owner.auth.mfa.challengeAndVerify({ factorId, code: totp(secret) })).error) throw new Error("verify");
    stage("código por correo");
    await requestCode(page, email);
    await submitCode(page, (await readCode(email)).code);
    await expect(page.locator("#mfa-code")).toBeVisible();
    await expect(page.locator("#new-password")).toHaveCount(0);
    stage("TOTP");
    await wait(31000 - Date.now() % 30000);
    await page.locator("#mfa-code").fill(totp(secret));
    await page.getByRole("button", { name: "Verificar", exact: true }).click();
    await expect(page.locator("#new-password")).toBeVisible();
    stage("cambio");
    const changed = newPassword();
    await submitPassword(page, changed);
    await expect(page).toHaveURL(/\/login\?password-reset=1$/);
    if ((await anon().auth.signInWithPassword({ email, password: changed })).error) throw new Error("clave nueva");
    if (!(await anon().auth.signInWithPassword({ email, password })).error) throw new Error("clave vieja");
  });
});

test("avisa si no pudo cerrar las sesiones y permite reintentar", async ({ page }) => {
  await withUser(async ({ email }, stage) => {
    stage("código");
    await requestCode(page, email);
    await submitCode(page, (await readCode(email)).code);
    await expect(page.locator("#new-password")).toBeVisible();
    stage("cierre fallido");
    await page.route("**/auth/v1/logout**", route => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await submitPassword(page, newPassword());
    await expect(page.getByText("Tu contraseña se cambió, pero", { exact: false })).toBeVisible();
    await expect(page).toHaveURL(/\/forgot-password$/);
    stage("reintento");
    await page.unroute("**/auth/v1/logout**");
    await page.getByRole("button", { name: "Reintentar cierre de sesiones" }).click();
    await expect(page).toHaveURL(/\/login\?password-reset=1$/);
  });
});

test("recargar o abrir con sesión obliga a pedir un código nuevo", async ({ page }) => {
  await withUser(async ({ email }, stage) => {
    stage("código");
    await requestCode(page, email);
    await submitCode(page, (await readCode(email)).code);
    await expect(page.locator("#new-password")).toBeVisible();
    stage("recarga");
    await page.reload();
    await expect(page.getByText("Ya hay una sesión abierta", { exact: false })).toBeVisible();
    await expect(page.locator("#recovery-email")).toBeVisible();
    await expect(page.locator("#new-password")).toHaveCount(0);
  });
});

test("un email inexistente recibe la misma respuesta y no crea cuenta", async ({ page }) => {
  const email = `trz31-e2e-${randomUUID()}@example.invalid`;
  await requestCode(page, email);
  await expect(page.locator("#recovery-code")).toBeVisible();
  const result = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (result.error) throw new Error("No se pudo verificar usuarios");
  expect(result.data.users.some(user => user.email === email)).toBe(false);
});

test("un código vencido permite pedir otro", async ({ page }) => {
  await page.route("**/auth/v1/recover**", route => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.route("**/auth/v1/verify**", route => route.fulfill({ status: 403, contentType: "application/json", headers: apiVersion, body: JSON.stringify({ code: "otp_expired", msg: "Token has expired" }) }));
  await requestCode(page, "trz31-vencido@example.invalid");
  await submitCode(page, "000001");
  await expect(page.getByText("No pudimos verificar el código.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pedir otro código" })).toBeEnabled();
});

test("informa el límite por origen", async ({ page }) => {
  await page.route("**/auth/v1/recover**", route => route.fulfill({ status: 429, contentType: "application/json", headers: apiVersion, body: JSON.stringify({ code: "over_request_rate_limit", msg: "rate limit" }) }));
  await page.goto("/forgot-password", { waitUntil: "networkidle" });
  await page.locator("#recovery-email").fill("trz31-limite@example.invalid");
  await page.getByRole("button", { name: "Enviar código" }).click();
  await expect(page.getByText("Se alcanzó un límite de solicitudes.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar código" })).toBeEnabled();
});

test("el límite por dirección no revela que la cuenta existe", async ({ page }) => {
  await page.route("**/auth/v1/recover**", route => route.fulfill({ status: 429, contentType: "application/json", headers: apiVersion, body: JSON.stringify({ code: "over_email_send_rate_limit", msg: "rate limit" }) }));
  await requestCode(page, "trz31-espera@example.invalid");
});
