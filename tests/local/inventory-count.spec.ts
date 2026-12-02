import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const admin = createClient("http://127.0.0.1:54321", process.env.TRZ_LOCAL_SERVICE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
test("conteo de depósito con handheld no modifica pallets y conserva permisos", async ({ browser }) => {
  test.setTimeout(180000);
  const company = randomUUID(), userIdList: string[] = [];
  const email = `trz15-${randomUUID()}@example.invalid`, password = randomBytes(18).toString("hex");
  const ids = { product: randomUUID(), batch: randomUUID(), expected: randomUUID(), other: randomUUID(), foreignWarehouse: randomUUID(), location: randomUUID(), otherLocation: randomUUID() };
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3102", viewport: { width: 390, height: 844 } });
  async function insert(table: string, value: object | object[]) { const result = await admin.from(table).insert(value); if (result.error) throw new Error(`No se pudo crear fixture ${table}: ${result.error.message}`); }
  try {
    const plan = await admin.from("subscription_plans").select("code").limit(1).single();
    if (plan.error || !plan.data) throw new Error("Falta plan local");
    const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (user.error || !user.data.user) throw new Error("No se pudo crear usuario");
    userIdList.push(user.data.user.id);
    await insert("companies", { id: company, name: "Prueba TRZ15" });
    await insert("users", { id: user.data.user.id, company_id: company, name: "Operador TRZ15", email, role: "warehouse_operator" });
    await insert("company_plans", { company_id: company, plan_code: plan.data.code });
    execFileSync("docker", ["exec", "supabase_db_TrazFlow-G8", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `insert into public.warehouses(company_id,code,name) values ('${company}','PRUEBA','Depósito prueba'), ('${company}','OTRO','Otro depósito')`], { stdio: "ignore" });
    await insert("warehouse_locations", [
      { id: ids.location, company_id: company, warehouse_code: "PRUEBA", code: "A", aisle: "A", rack: "1", level: "1", position: "1" },
      { id: ids.otherLocation, company_id: company, warehouse_code: "PRUEBA", code: "B", aisle: "B", rack: "1", level: "1", position: "1" },
    ]);
    await insert("products", { id: ids.product, company_id: company, sku: "PRUEBA", name: "Producto prueba", unit_of_measure: "cajas" });
    await insert("batches", { id: ids.batch, company_id: company, product_id: ids.product, batch_number: "LOTE", quantity: 100 });
    await insert("pallets", [
      { id: ids.expected, company_id: company, batch_id: ids.batch, qr_code: `TRZ15-A-${company}`, quantity: 3, warehouse_code: "PRUEBA", current_location_id: ids.location, current_location: "PRUEBA / A" },
      { id: ids.other, company_id: company, batch_id: ids.batch, qr_code: `TRZ15-B-${company}`, quantity: 2, warehouse_code: "PRUEBA", current_location_id: ids.otherLocation, current_location: "PRUEBA / B" },
      { id: ids.foreignWarehouse, company_id: company, batch_id: ids.batch, qr_code: `TRZ15-C-${company}`, quantity: 1, warehouse_code: "OTRO" },
    ]);
    const actor = createClient("http://127.0.0.1:54321", process.env.TRZ_LOCAL_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    if ((await actor.auth.signInWithPassword({ email, password })).error) throw new Error("No se pudo autenticar fixture");
    // Retarda la inserción de la fotografía solo para esta empresa temporal;
    // una actualización concurrente no debe cambiar el snapshot de la sentencia.
    const suffix = company.replaceAll("-", "");
    const trigger = `trz15_pause_${suffix}`;
    const functionName = `trz15_pause_${suffix}`;
    const sql = (statement: string) => execFileSync("docker", ["exec", "supabase_db_TrazFlow-G8", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", statement], { stdio: "ignore" });
    try {
      sql(`create function public.${functionName}() returns trigger language plpgsql as $$ begin if exists(select 1 from public.inventory_count_sessions s where s.id=new.session_id and s.company_id='${company}') then perform pg_sleep(1.5); end if; return new; end $$; create trigger ${trigger} before insert on public.inventory_count_items for each row execute function public.${functionName}();`);
      const snapshotRequest = actor.rpc("inventory_count_start", { p_warehouse: "PRUEBA", p_location: null }).then(result => result);
      await new Promise(resolve => setTimeout(resolve, 500));
      const changed = await admin.from("pallets").update({ status: "assigned" }).eq("id", ids.other);
      if (changed.error) throw new Error("No se pudo cambiar el fixture concurrente");
      const snapshotSession = await snapshotRequest;
      if (snapshotSession.error || !snapshotSession.data) throw new Error("No se pudo capturar la sesión concurrente");
      const captured = await actor.from("inventory_count_items").select("pallet_id,snapshot").eq("session_id", snapshotSession.data);
      expect(captured.error).toBeNull();
      const item = captured.data?.find(row => row.pallet_id === ids.other);
      expect(item?.snapshot.status).toBe("in_warehouse");
      if ((await actor.rpc("inventory_count_close", { p_session: snapshotSession.data })).error) throw new Error("No se pudo cerrar fixture concurrente");
    } finally {
      sql(`drop trigger if exists ${trigger} on public.inventory_count_items; drop function if exists public.${functionName}()`);
    }
    if ((await admin.from("pallets").update({ status: "in_warehouse" }).eq("id", ids.other)).error) throw new Error("No se pudo restaurar fixture");
    const raceSession = await actor.rpc("inventory_count_start", { p_warehouse: "PRUEBA", p_location: null });
    if (raceSession.error || !raceSession.data) throw new Error("No se pudo crear sesión de concurrencia");
    const concurrent = await Promise.all([
      actor.rpc("inventory_count_scan", { p_session: raceSession.data, p_code: `TRZ15-A-${company}` }),
      actor.rpc("inventory_count_scan", { p_session: raceSession.data, p_code: `TRZ15-A-${company}` }),
    ]);
    expect(concurrent.map(result => result.data).sort()).toEqual(["duplicate", "saved"]);
    const concurrentClose = await Promise.all([
      actor.rpc("inventory_count_close", { p_session: raceSession.data }),
      actor.rpc("inventory_count_close", { p_session: raceSession.data }),
    ]);
    expect(concurrentClose.map(result => result.data).sort()).toEqual(["already_closed", "closed"]);
    expect((await actor.rpc("inventory_count_scan", { p_session: raceSession.data, p_code: `TRZ15-B-${company}` })).error?.code).toBe("55000");
    const mixedRace = await actor.rpc("inventory_count_start", { p_warehouse: "PRUEBA", p_location: null });
    if (mixedRace.error || !mixedRace.data) throw new Error("No se pudo crear sesión para cierre concurrente");
    const [racingScan, racingClose] = await Promise.all([
      actor.rpc("inventory_count_scan", { p_session: mixedRace.data, p_code: `TRZ15-B-${company}` }),
      actor.rpc("inventory_count_close", { p_session: mixedRace.data }),
    ]);
    expect(racingClose.data).toBe("closed");
    expect(racingScan.data === "saved" || racingScan.error?.code === "55000").toBe(true);
    const finalRace = await actor.from("inventory_count_items").select("scanned_at,final_classification").eq("session_id", mixedRace.data).eq("pallet_id", ids.other).single();
    expect(finalRace.error).toBeNull();
    expect(Boolean(finalRace.data?.scanned_at)).toBe(racingScan.data === "saved");
    expect(finalRace.data?.final_classification).toBe(racingScan.data === "saved" ? "matched" : "pending");
    const before = await admin.from("pallets").select("id,status,current_location_id,warehouse_code,quantity").eq("company_id", company).order("id");
    if (before.error) throw new Error("No se pudo leer fixture");
    const page = await context.newPage(); await page.goto("/login");
    await page.locator("#email").fill(email); await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/dashboard/inventory/count");
    await page.getByLabel("Depósito", { exact: true }).selectOption("PRUEBA");
    await page.getByLabel("Ubicación (opcional)").selectOption(ids.location);
    await page.getByRole("button", { name: "Iniciar conteo" }).click();
    await expect(page.getByText(/Esperados: 1/)).toBeVisible();
    const field = page.getByLabel("Código del pallet");
    await expect(field).toBeFocused();
    const pending = page.getByRole("heading", { name: "Pendientes de escaneo" }).locator("..");
    await expect(pending.getByText(/Pendiente de escaneo/)).toBeVisible();
    await insert("movements", { pallet_id: ids.expected, user_id: user.data.user.id, origin_location: "Anterior", destination_location: "PRUEBA / A", resulting_status: "in_warehouse", created_at: "2000-01-01T00:00:00Z" });
    await page.getByRole("button", { name: "Actualizar revisión de movimientos" }).click();
    await expect(pending.getByText(/Pendiente de escaneo/)).toBeVisible();
    await insert("movements", { pallet_id: ids.expected, user_id: user.data.user.id, origin_location: "Anterior", destination_location: "PRUEBA / A", resulting_status: "in_warehouse" });
    await page.getByRole("button", { name: "Actualizar revisión de movimientos" }).click();
    await expect(pending.getByText(/Movimiento posterior detectado/)).toBeVisible();
    await field.focus();
    await field.fill(`TRZ15-A-${company}`); await field.press("Enter");
    await expect(page.getByText("Pallet contado.")).toBeVisible();
    await expect(page.getByText(/Coincide · Requiere revisión/)).toBeVisible();
    await expect(field).toBeFocused();
    await field.fill(`TRZ15-A-${company}`); await field.press("Enter");
    await expect(page.getByText("Este pallet ya fue contado.")).toBeVisible();
    await field.fill(`TRZ15-B-${company}`); await field.press("Enter");
    await expect(page.getByText(/Pallet encontrado fuera del alcance esperado/)).toBeVisible();
    await expect(page.getByText(/Encontrado en ubicación diferente · Requiere revisión/)).toBeVisible();
    await field.fill("QR-NO-EXISTE"); await field.press("Enter");
    await expect(page.getByText(/no existe o no está disponible/)).toBeVisible();
    await field.fill(`TRZ15-C-${company}`); await field.press("Enter");
    await expect(page.getByText(/pertenece a otro depósito/)).toBeVisible();
    await page.getByRole("button", { name: "Escanear con cámara" }).click();
    const scanner = page.getByRole("dialog", { name: "Escanear pallet" });
    await expect(scanner).toBeVisible();
    await scanner.getByRole("button", { name: "Cancelar" }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const after = await admin.from("pallets").select("id,status,current_location_id,warehouse_code,quantity").eq("company_id", company).order("id");
    expect(after.data).toEqual(before.data);
    await page.reload();
    await expect(page.getByRole("button", { name: "Iniciar conteo" })).toBeVisible();
    await page.getByRole("button", { name: /PRUEBA · Abierto/ }).click();
    await expect(page.getByText(/Esperados: 1/)).toBeVisible();
    await expect(page.getByText(/Encontrado en ubicación diferente · Requiere revisión/)).toBeVisible();
    await page.getByRole("button", { name: "Cerrar inventario" }).click();
    await expect(page.getByText("Inventario cerrado.")).toBeVisible();
    await expect(page.getByLabel("Código del pallet")).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: /PRUEBA · Cerrado/ }).first().click();
    await expect(page.getByText(/Estado: Cerrado/)).toBeVisible();
  } finally {
    await context.close();
    execFileSync("docker", ["exec", "supabase_db_TrazFlow-G8", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `delete from public.inventory_count_sessions where company_id='${company}'`], { stdio: "ignore" });
    const movements = await admin.from("movements").delete().in("pallet_id", [ids.expected, ids.other, ids.foreignWarehouse]);
    if (movements.error) throw new Error("Falló limpieza de movimientos de prueba");
    for (const [table, column] of [["pallets", "company_id"], ["batches", "company_id"], ["products", "company_id"], ["warehouse_locations", "company_id"]] as const) {
      const deleted = await admin.from(table).delete().eq(column, company);
      if (deleted.error) throw new Error(`Falló limpieza de ${table}: ${deleted.error.message}`);
    }
    execFileSync("docker", ["exec", "supabase_db_TrazFlow-G8", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `delete from public.warehouses where company_id='${company}'`], { stdio: "ignore" });
    for (const [table, column] of [["users", "company_id"], ["company_plans", "company_id"], ["companies", "id"]] as const) {
      const deleted = await admin.from(table).delete().eq(column, company);
      if (deleted.error) throw new Error(`Falló limpieza de ${table}: ${deleted.error.message}`);
    }
    for (const id of userIdList) if ((await admin.auth.admin.deleteUser(id)).error) throw new Error("Falló limpieza de usuario");
  }
});
