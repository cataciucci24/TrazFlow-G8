import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

// Solo Supabase local y usuarios efímeros. No guardar trazas ni screenshots del secreto.
const url = "http://127.0.0.1:54321";
const admin = createClient(url, process.env.TRZ_LOCAL_SERVICE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
function totp(secret: string) {
  let buffer = 0, bits = 0; const bytes: number[] = [];
  for (const c of secret.toUpperCase().replace(/=+$/, "")) {
    const value = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
    if (value < 0) throw new Error("Formato de secreto inválido");
    buffer = (buffer << 5) | value; bits += 5;
    if (bits >= 8) { bytes.push((buffer >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = createHmac("sha1", Buffer.from(bytes)).update(counter).digest(); const offset = hash[19] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
}
async function nextCodeWindow() { await new Promise(resolve => setTimeout(resolve, 31000 - Date.now() % 30000)); }

test("MFA real: activar, ingresar, cerrar sesión y desactivar", async ({ browser }) => {
  test.setTimeout(180000);
  const email = `trz30-e2e-${randomUUID()}@example.invalid`, password = randomBytes(18).toString("hex"), company = randomUUID();
  let userId = "";
  let context = await browser.newContext({ baseURL: "http://127.0.0.1:3102" });
  try {
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw new Error("No se pudo crear el usuario local");
    userId = created.data.user.id;
    const plan = await admin.from("subscription_plans").select("code").limit(1).single();
    if (plan.error || !plan.data) throw new Error("Falta catálogo local de planes");
    const companyResult = await admin.from("companies").insert({ id: company, name: "Prueba MFA" });
    if (companyResult.error) throw new Error("No se pudo crear la empresa local");
    const profileResult = await admin.from("users").insert({ id: userId, company_id: company, name: "Prueba MFA", email, role: "logistics_manager" });
    if (profileResult.error) throw new Error("No se pudo crear el perfil local");
    const planResult = await admin.from("company_plans").insert({ company_id: company, plan_code: plan.data.code });
    if (planResult.error) throw new Error("No se pudo asignar el plan local");
    let page = await context.newPage();
    await page.goto("/login");
    await page.locator("#email").fill(email); await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
    await page.goto("/dashboard/security");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Activar verificación" }).click();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(page.getByText("Configuración cancelada.")).toBeVisible();
    await page.getByRole("button", { name: "Activar verificación" }).click();
    await expect(page.getByAltText("Código QR para configurar el autenticador")).toBeVisible();
    const secret = await page.locator("code").innerText();
    await page.locator("#security-code").fill(totp(secret));
    await page.getByRole("button", { name: "Confirmar activación" }).click();
    await expect(page.getByText("La verificación está activada.")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
    const storageState = await context.storageState();
    await context.close(); context = await browser.newContext({ baseURL: "http://127.0.0.1:3102", storageState });
    page = await context.newPage(); await page.goto("/dashboard/security");
    await expect(page.getByText("La verificación está activada.")).toBeVisible();
    const otherContext = await browser.newContext({ baseURL: "http://127.0.0.1:3102" });
    try {
      const otherPage = await otherContext.newPage(); await otherPage.goto("/login");
      await otherPage.locator("#email").fill(email); await otherPage.locator("#password").fill(password);
      await otherPage.getByRole("button", { name: "Ingresar", exact: true }).click();
      await expect(otherPage).toHaveURL(/\/auth\/verify/);
      await nextCodeWindow();
      await otherPage.locator("#mfa-code").fill(totp(secret));
      await otherPage.getByRole("button", { name: "Verificar", exact: true }).click();
      await expect(otherPage).toHaveURL(/\/dashboard(?:\?|$)/);
      await page.reload();
      await expect(page.getByText("La verificación está activada.")).toBeVisible();
    } finally { await otherContext.close(); }
    await page.getByRole("button", { name: "Cerrar sesión" }).first().click();
    await expect(page).toHaveURL(/\/login/);
    await page.locator("#email").fill(email); await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page).toHaveURL(/\/auth\/verify/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/auth\/verify/);
    await page.locator("#mfa-code").fill("000001");
    await expect(page.locator("#mfa-code")).toHaveValue("000001");
    await page.locator("#mfa-code").fill(String((Number(totp(secret)) + 1) % 1000000).padStart(6, "0"));
    await page.getByRole("button", { name: "Verificar", exact: true }).click();
    await expect(page.getByText(/No pudimos verificar el código/)).toBeVisible();
    await nextCodeWindow();
    await page.locator("#mfa-code").fill(totp(secret));
    await page.getByRole("button", { name: "Verificar", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
    await page.goto("/dashboard/security");
    await page.getByRole("button", { name: "Desactivar", exact: true }).click();
    await nextCodeWindow();
    await page.locator("#security-code").fill(totp(secret));
    await page.getByRole("button", { name: "Confirmar desactivación" }).click();
    await expect(page.getByText("La verificación en dos pasos no está activada.")).toBeVisible();
  } finally {
    await context.close();
    const failures: string[] = [];
    if (userId && (await admin.from("users").delete().eq("id", userId)).error) failures.push("perfil");
    if ((await admin.from("company_plans").delete().eq("company_id", company)).error) failures.push("plan");
    if ((await admin.from("companies").delete().eq("id", company)).error) failures.push("empresa");
    if (userId && (await admin.auth.admin.deleteUser(userId)).error) failures.push("usuario");
    if (failures.length) throw new Error(`No se pudieron limpiar los fixtures: ${failures.join(", ")}`);
  }
});

test("depósito y chofer pueden activar MFA y deben verificar el siguiente ingreso", async ({ browser }) => {
  test.setTimeout(180000);
  const company = randomUUID();
  const users: { id: string; email: string; password: string; role: "warehouse_operator" | "driver_operator" }[] = [];
  try {
    const plan = await admin.from("subscription_plans").select("code").limit(1).single();
    if (plan.error || !plan.data) throw new Error("Falta catálogo local de planes");
    if ((await admin.from("companies").insert({ id: company, name: "Prueba MFA roles" })).error) throw new Error("No se pudo crear la empresa local");
    if ((await admin.from("company_plans").insert({ company_id: company, plan_code: plan.data.code })).error) throw new Error("No se pudo asignar el plan local");
    for (const role of ["warehouse_operator", "driver_operator"] as const) {
      const email = `trz30-e2e-${randomUUID()}@example.invalid`, password = randomBytes(18).toString("hex");
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (created.error || !created.data.user) throw new Error("No se pudo crear el usuario local");
      const user = { id: created.data.user.id, email, password, role }; users.push(user);
      if ((await admin.from("users").insert({ id: user.id, company_id: company, name: "Prueba MFA", email, role })).error) throw new Error("No se pudo crear el perfil local");
      const context = await browser.newContext({ baseURL: "http://127.0.0.1:3102" });
      try {
        const page = await context.newPage(); await page.goto("/login");
        await page.locator("#email").fill(email); await page.locator("#password").fill(password);
        await page.getByRole("button", { name: "Ingresar", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard/);
        await page.goto("/dashboard/security");
        await page.getByRole("button", { name: "Activar verificación" }).click();
        const secret = await page.locator("code").innerText();
        await page.locator("#security-code").fill(totp(secret));
        await page.getByRole("button", { name: "Confirmar activación" }).click();
        await expect(page.getByText("La verificación está activada.")).toBeVisible();
        await page.getByRole("button", { name: "Cerrar sesión" }).first().click();
        await expect(page).toHaveURL(/\/login/);
        await page.locator("#email").fill(email); await page.locator("#password").fill(password);
        await page.getByRole("button", { name: "Ingresar", exact: true }).click();
        await expect(page).toHaveURL(/\/auth\/verify/);
      } finally { await context.close(); }
    }
  } finally {
    const failures: string[] = [];
    for (const user of users) {
      if ((await admin.from("users").delete().eq("id", user.id)).error) failures.push("perfil");
      if ((await admin.auth.admin.deleteUser(user.id)).error) failures.push("usuario");
    }
    if ((await admin.from("company_plans").delete().eq("company_id", company)).error) failures.push("plan");
    if ((await admin.from("companies").delete().eq("id", company)).error) failures.push("empresa");
    if (failures.length) throw new Error(`No se pudieron limpiar los fixtures: ${failures.join(", ")}`);
  }
});
