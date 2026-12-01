import { test } from "node:test";
import assert from "node:assert/strict";
import { adaptLegacyClaims } from "./sql-legacy-claims.mjs";

test("adapta solo la asignación heredada y conserva sus argumentos", () => {
  assert.equal(adaptLegacyClaims("select set_config('request.jwt.claim.sub', uid::text, true);"),
    "select pg_temp.trz30_legacy_sub( uid::text, true);");
});
test("no modifica archivos con claims explícitas, incluso inválidas y mezcladas", () => {
  const sql = "select set_config('request.jwt.claim.sub', '', true); select set_config('request.jwt.claims', '{invalid', true);";
  assert.equal(adaptLegacyClaims(sql), sql);
});
test("no transforma comentarios, strings ni funciones calificadas", () => {
  const sql = "-- set_config('request.jwt.claim.sub', 'x', true)\n/* set_config('request.jwt.claim.sub', 'x', true) */\nselect 'set_config(''request.jwt.claim.sub'', ''x'', true)', other.set_config('request.jwt.claim.sub', 'x', true);";
  assert.equal(adaptLegacyClaims(sql), sql);
});
test("conserva la asignación de sub vacío usada para simular ausencia de sesión", () => {
  assert.equal(adaptLegacyClaims("select set_config('request.jwt.claim.sub', '', true);"),
    "select pg_temp.trz30_legacy_sub( '', true);");
});
