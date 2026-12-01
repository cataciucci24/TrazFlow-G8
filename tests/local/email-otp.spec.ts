import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

const admin = createClient("http://127.0.0.1:54321", process.env.TRZ_LOCAL_SERVICE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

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
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error("No llegó el correo de prueba a Mailpit");
}

test("ingreso por correo para los tres roles y conservación de la sesión", async ({ browser }) => {
  test.setTimeout(180000);
  const company = randomUUID();
  const ids: string[] = [];
  let stage = "preparación";
  try {
    const plan = await admin.from("subscription_plans").select("code").limit(1).single();
    if (plan.error || !plan.data) throw new Error("Falta plan local");
    if ((await admin.from("companies").insert({ id: company, name: "Prueba TRZ29" })).error) throw new Error("No se pudo crear empresa");
    if ((await admin.from("company_plans").insert({ company_id: company, plan_code: plan.data.code })).error) throw new Error("No se pudo crear plan");
    for (const role of ["logistics_manager", "warehouse_operator", "driver_operator"] as const) {
      const email = `trz29-e2e-${randomUUID()}@example.invalid`;
      const created = await admin.auth.admin.createUser({ email, password: randomBytes(18).toString("hex"), email_confirm: true });
      if (created.error || !created.data.user) throw new Error("No se pudo crear usuario");
      ids.push(created.data.user.id);
      if ((await admin.from("users").insert({ id: created.data.user.id, company_id: company, email, name: "Prueba TRZ29", role })).error) throw new Error("No se pudo crear perfil");
      const context = await browser.newContext({ baseURL: "http://127.0.0.1:3102", viewport: { width: 390, height: 844 } });
      try {
        const page = await context.newPage();
        await page.goto("/login");
        await page.getByRole("button", { name: "Ingresar con código por correo" }).click();
        await page.locator("#otp-email").fill(email);
        await page.getByRole("button", { name: "Enviar código" }).click();
        await expect(page.getByRole("status")).toContainText("Si existe una cuenta");
        stage = "lectura de correo";
        const first = await readCode(email);
        stage = "código incorrecto";
        await page.locator("#email-code").fill("000001");
        await expect(page.locator("#email-code")).toHaveValue("000001");
        await page.getByRole("button", { name: "Ingresar con código", exact: true }).click();
        await expect(page.getByText("No pudimos verificar el código.", { exact: false })).toBeVisible();
        await new Promise(resolve => setTimeout(resolve, 1200));
        await page.getByRole("button", { name: "Reenviar código" }).click();
        stage = "lectura del reenvío";
        const latest = await readCode(email, [first.id]);
        stage = "verificación del código";
        await page.locator("#email-code").fill(latest.code);
        await page.getByRole("button", { name: "Ingresar con código", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard/);
        if (role === "logistics_manager") {
          stage = "uso único";
          const replay = createClient("http://127.0.0.1:54321", process.env.TRZ_LOCAL_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
          if (!(await replay.auth.verifyOtp({ email, token: latest.code, type: "email" })).error) throw new Error("El código usado fue aceptado nuevamente");
        }
        stage = "persistencia";
        await page.reload({ waitUntil: "networkidle" });
        await expect(page).toHaveURL(/\/dashboard/);
        const reopened = await browser.newContext({ baseURL: "http://127.0.0.1:3102", storageState: await context.storageState() });
        try {
          const reopenedPage = await reopened.newPage();
          await reopenedPage.goto("/dashboard");
          await expect(reopenedPage).toHaveURL(/\/dashboard/);
        } finally { await reopened.close(); }
        if (role === "logistics_manager") {
          await page.setViewportSize({ width: 1280, height: 720 });
          stage = "activación TOTP";
          await page.goto("/dashboard/security");
          stage = "botón de activación TOTP";
          await page.getByRole("button", { name: "Activar verificación" }).click();
          stage = "lectura TOTP";
          const secret = await page.locator("code").innerText();
          await page.locator("#security-code").fill(totp(secret));
          await page.getByRole("button", { name: "Confirmar activación" }).click();
          stage = "confirmación TOTP";
          await expect(page.getByText("La verificación está activada.")).toBeVisible();
          stage = "protección de datos con AAL1";
          const direct = createClient("http://127.0.0.1:54321", process.env.TRZ_LOCAL_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
          await new Promise(resolve => setTimeout(resolve, 1200));
          if ((await direct.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })).error) throw new Error("No se pudo solicitar código directo");
          const directCode = await readCode(email, [first.id, latest.id]);
          if ((await direct.auth.verifyOtp({ email, token: directCode.code, type: "email" })).error) throw new Error("No se pudo iniciar sesión directa");
          const blocked = await direct.from("users").select("id").eq("id", created.data.user.id);
          if (blocked.error || blocked.data?.length !== 0) throw new Error("RLS no bloqueó AAL1");
          const rpc = await direct.rpc("get_company_subscription_access");
          if (!rpc.error || rpc.error.code !== "42501") throw new Error("RPC no bloqueó AAL1");
          stage = "logout y nuevo ingreso";
          await page.getByRole("button", { name: "Cerrar sesión" }).first().click();
          await expect(page).toHaveURL(/\/login/);
          await page.getByRole("button", { name: "Ingresar con código por correo" }).click();
          await page.locator("#otp-email").fill(email);
          await new Promise(resolve => setTimeout(resolve, 1200));
          await page.getByRole("button", { name: "Enviar código" }).click();
          await expect(page.getByRole("status")).toContainText("Si existe una cuenta");
          stage = "correo con TOTP";
          const fresh = await readCode(email, [first.id, latest.id, directCode.id]);
          await page.locator("#email-code").fill(fresh.code);
          await page.getByRole("button", { name: "Ingresar con código", exact: true }).click();
          stage = "redirección a TOTP";
          await expect(page).toHaveURL(/\/auth\/verify/);
          await page.goto("/dashboard");
          await expect(page).toHaveURL(/\/auth\/verify/);
          await new Promise(resolve => setTimeout(resolve, 31000 - Date.now() % 30000));
          await page.locator("#mfa-code").fill(totp(secret));
          await page.getByRole("button", { name: "Verificar", exact: true }).click();
          await expect(page).toHaveURL(/\/dashboard/);
        }
      } finally { await context.close(); }
    }
  } catch {
    // Do not let Playwright include email codes or factor secrets in failure logs.
    throw new Error(`Falló la prueba de ingreso por correo en la etapa: ${stage}.`);
  } finally {
    for (const id of ids) {
      if ((await admin.from("users").delete().eq("id", id)).error) throw new Error("Falló limpieza de perfil");
      if ((await admin.auth.admin.deleteUser(id)).error) throw new Error("Falló limpieza de usuario");
    }
    if ((await admin.from("company_plans").delete().eq("company_id", company)).error) throw new Error("Falló limpieza de plan");
    if ((await admin.from("companies").delete().eq("id", company)).error) throw new Error("Falló limpieza de empresa");
  }
});

test("correo desconocido muestra respuesta genérica y no crea cuenta", async ({ page }) => {
  const email = `trz29-e2e-${randomUUID()}@example.invalid`;
  await page.goto("/login");
  await page.getByRole("button", { name: "Ingresar con código por correo" }).click();
  await page.locator("#otp-email").fill(email);
  await page.getByRole("button", { name: "Enviar código" }).click();
  await expect(page.getByRole("status")).toContainText("Si existe una cuenta");
  const result = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (result.error) throw new Error("No se pudo verificar usuarios");
  expect(result.data.users.some(user => user.email === email)).toBe(false);
  await page.getByRole("button", { name: "Volver al ingreso con contraseña" }).click();
  await expect(page.locator("#password")).toBeVisible();
});

test("un código vencido permite solicitar otro", async ({ page }) => {
  await page.route("**/auth/v1/otp", route => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.route("**/auth/v1/verify", route => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "otp_expired", msg: "Token has expired" }) }));
  await page.goto("/login");
  await page.getByRole("button", { name: "Ingresar con código por correo" }).click();
  await page.locator("#otp-email").fill("trz29-vencido@example.invalid");
  await page.getByRole("button", { name: "Enviar código" }).click();
  await page.locator("#email-code").fill("000001");
  await page.getByRole("button", { name: "Ingresar con código", exact: true }).click();
  await expect(page.getByText("No pudimos verificar el código.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reenviar código" })).toBeEnabled();
});

test("informa el límite de solicitudes y permite volver a intentar", async ({ page }) => {
  await page.route("**/auth/v1/otp", route => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ code: "over_email_send_rate_limit", msg: "rate limit exceeded" }) }));
  await page.goto("/login");
  await page.getByRole("button", { name: "Ingresar con código por correo" }).click();
  await page.locator("#otp-email").fill("trz29-limite@example.invalid");
  await page.getByRole("button", { name: "Enviar código" }).click();
  await expect(page.getByText("Se alcanzó un límite de solicitudes.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar código" })).toBeEnabled();
});
