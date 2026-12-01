// Crea un Supabase efímero para probar Auth real sin tocar la instancia habitual.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const project = `trz29-expiry-${randomUUID().slice(0, 8)}`;
const workdir = mkdtempSync(join(tmpdir(), "trz29-expiry-"));
const cli = "node_modules/supabase/dist/supabase.js";
const run = args => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
let started = false;
try {
  mkdirSync(join(workdir, "supabase", "templates"), { recursive: true });
  const config = readFileSync("supabase/config.toml", "utf8")
    .replace(/project_id = "[^"]+"/, `project_id = "${project}"`)
    .replace("otp_expiry = 3600", "otp_expiry = 5")
    .replace(/(\[db\.seed\][\s\S]*?)enabled = true/, "$1enabled = false")
    .replace(/5432([0-9])/g, "5542$1");
  if (!config.includes("otp_expiry = 5") || !config.includes(`project_id = "${project}"`)) throw new Error("Configuración aislada inválida");
  writeFileSync(join(workdir, "supabase", "config.toml"), config);
  writeFileSync(join(workdir, "supabase", "templates", "magic-link.html"), readFileSync("supabase/templates/magic-link.html"));
  started = true;
  run(["start", "--workdir", workdir, "-x", "realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor"]);
  const status = JSON.parse(run(["status", "--workdir", workdir, "-o", "json"]));
  if (status.API_URL !== "http://127.0.0.1:55421") throw new Error("La instancia aislada no usa el puerto esperado");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, options);
  const client = createClient(status.API_URL, status.ANON_KEY, options);
  const email = `trz29-expiry-${randomUUID()}@example.invalid`;
  let userId;
  try {
    const created = await admin.auth.admin.createUser({ email, password: randomBytes(18).toString("hex"), email_confirm: true });
    if (created.error || !created.data.user) throw new Error("No se pudo crear el usuario aislado");
    userId = created.data.user.id;
    const sent = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (sent.error) throw new Error("No se pudo solicitar el código");
    const tooSoon = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (tooSoon.error?.status !== 429) throw new Error("No se observó el límite de frecuencia esperado");
    let code;
    for (let i = 0; i < 30 && !code; i++) {
      const list = await (await fetch(`http://127.0.0.1:55424/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
      if (list.messages?.length) {
        const message = await (await fetch(`http://127.0.0.1:55424/api/v1/message/${list.messages[0].ID}`)).json();
        code = (message.HTML ?? message.Text ?? "").match(/<strong>(\d{6})<\/strong>/)?.[1];
      }
      if (!code) await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!code) throw new Error("No se recibió el correo en Mailpit aislado");
    await new Promise(resolve => setTimeout(resolve, 7000));
    const expired = await client.auth.verifyOtp({ email, token: code, type: "email" });
    if (expired.error?.code !== "otp_expired" || expired.data.session) throw new Error("Auth no rechazó el código vencido");
    const resent = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (resent.error) throw new Error("No se pudo reenviar tras esperar");
  } finally {
    if (userId && (await admin.auth.admin.deleteUser(userId)).error) throw new Error("No se pudo eliminar el usuario aislado");
  }
} catch {
  throw new Error("Falló la prueba aislada de Auth; no se registraron códigos ni credenciales.");
} finally {
  try {
    if (started) run(["stop", "--workdir", workdir, "--project-id", project, "--no-backup"]);
  } catch {
    throw new Error(`No se pudo detener la instancia aislada ${project}; revisar Docker.`);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}
console.log("Auth y Mailpit reales: límite de frecuencia, expiración y reenvío aprobados.");
