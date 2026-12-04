import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "vitest";

test.skipIf(process.env.TRAZFLOW_SQL_INTEGRATION !== "1")("dos conexiones compiten por un código y la resolución ve solo la asociación confirmada", async () => {
  const project = /^project_id\s*=\s*"([A-Za-z0-9_.-]+)"/m.exec(readFileSync("supabase/config.toml", "utf8"))?.[1];
  assert.ok(project);
  const database = process.env.TRAZFLOW_USB3_TEST_DB ?? "postgres";
  assert.match(database, /^(postgres|trazflow_usb3_test_[a-z0-9_]+)$/);
  const args = ["exec", "-i", `supabase_db_${project}`, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Atq"];
  function sql(input: string) {
    const result = spawnSync("docker", args, { input, encoding: "utf8", timeout: 15_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  async function until(check: () => boolean, message: string) {
    const deadline = Date.now() + 10_000;
    while (!check()) {
      assert.ok(Date.now() < deadline, message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const company = "0b310000-0000-0000-0000-000000000001";
  const manager = "0b310000-0000-0000-0000-000000000011";
  const first = "0b310000-0000-0000-0000-000000000041";
  const second = "0b310000-0000-0000-0000-000000000042";
  const asManager = `set local role authenticated;
    set local request.jwt.claims = '{"role":"authenticated","sub":"${manager}","aal":"aal1"}';`;
  type Session = {
    process: ChildProcessWithoutNullStreams;
    closed: Promise<unknown[]>;
    output: () => string;
    errors: () => string;
  };
  const children: Session[] = [];
  function start(): Session {
    const process = spawn("docker", args, { stdio: "pipe" });
    let out = "", error = "";
    process.stdout.on("data", chunk => { out += String(chunk); });
    process.stderr.on("data", chunk => { error += String(chunk); });
    process.stdin.on("error", () => undefined);
    const closed = once(process, "close");
    const session = { process, closed, output: () => out, errors: () => error };
    children.push(session);
    return session;
  }
  const resolveCode = `begin; ${asManager}
    select pallet_id from public.resolve_pallet_scan('000-USB3-RACE'); rollback;`;

  sql(`begin;
    insert into public.companies(id,name) values ('${company}','USB3 concurrency');
    insert into auth.users(id,email) values ('${manager}','usb3-concurrency@example.invalid');
    insert into public.users(id,company_id,name,email,role)
      values ('${manager}','${company}','Logística','usb3-concurrency@example.invalid','logistics_manager');
    insert into public.products(id,company_id,sku,name,unit_of_measure)
      values ('0b310000-0000-0000-0000-000000000021','${company}','RACE','Producto','unidades');
    insert into public.batches(id,product_id,batch_number,quantity)
      values ('0b310000-0000-0000-0000-000000000031','0b310000-0000-0000-0000-000000000021','RACE',100);
    insert into public.warehouses(company_id,code,name) values ('${company}','USB3','Depósito');
    insert into public.pallets(id,company_id,batch_id,quantity,warehouse_code) values
      ('${first}','${company}','0b310000-0000-0000-0000-000000000031',1,'USB3'),
      ('${second}','${company}','0b310000-0000-0000-0000-000000000031',1,'USB3');
    commit;`);

  try {
    const winner = start();
    winner.process.stdin.write(`begin; set local statement_timeout='15s'; ${asManager}
      select public.associate_external_pallet_code('${first}','000-USB3-RACE','CODE_128');
      select 'ASSOCIATED';\n`);
    await until(() => winner.output().includes("ASSOCIATED"), "La primera conexión no insertó la asociación");
    assert.equal(sql(resolveCode), "");

    const competitor = start();
    competitor.process.stdin.end(`\\set VERBOSITY verbose
      begin; set local application_name='usb3-code-race'; set local statement_timeout='15s'; ${asManager}
      select public.associate_external_pallet_code('${second}','000-USB3-RACE','PDF_417'); commit;\n`);
    await until(() => sql("select exists(select 1 from pg_stat_activity where application_name='usb3-code-race' and wait_event_type='Lock');") === "t",
      "La segunda conexión no esperó la restricción única");
    winner.process.stdin.end("commit;\n");
    assert.equal((await winner.closed)[0], 0, winner.errors());
    assert.equal((await competitor.closed)[0], 3);
    assert.match(competitor.errors(), /23505/);
    assert.equal(sql(resolveCode), first);
    assert.equal(sql(`select count(*) from public.pallet_scan_code_audit where company_id='${company}';`), "1");
  } finally {
    for (const child of children) if (!child.process.stdin.destroyed) child.process.stdin.end("rollback;\n");
    await Promise.allSettled(children.map(session => session.closed));
    sql(`begin;
      delete from public.pallets where company_id='${company}';
      delete from public.pallet_scan_code_audit where company_id='${company}';
      delete from public.batches where company_id='${company}';
      delete from public.products where company_id='${company}';
      delete from public.warehouses where company_id='${company}';
      delete from public.users where id='${manager}';
      delete from auth.users where id='${manager}';
      delete from public.companies where id='${company}';
      commit;`);
  }
}, 45_000);
