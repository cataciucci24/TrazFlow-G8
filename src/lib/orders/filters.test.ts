import { expect, test } from "vitest";
import { applyOrderFilters, countPanelFilters, hasOrderFilters, matchesOrderSearch, readOrderFilters } from "./filters";

const id = "10000000-0000-4000-8000-000000000001";
const empty = { status: "", distributor: "", q: "", from: "", to: "", origin: "" };

test("normaliza UUID en mayúsculas para conservar la selección de distribuidora", () => {
  expect(readOrderFilters({ distributor: "ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB" }).distributor)
    .toBe("abcdefab-cdef-abcd-efab-cdefabcdefab");
});

test("un filtro inválido no borra el otro filtro válido", () => {
  expect(readOrderFilters({ status: "constructor", distributor: id })).toEqual({ ...empty, distributor: id });
  expect(readOrderFilters({ status: "draft", distributor: "eq.otra-empresa" })).toEqual({ ...empty, status: "draft" });
});
test.each(["draft", "validating", "has_discrepancy", "confirmed", "delivered", "delivered_with_discrepancy"])("acepta el estado %s", status => {
  expect(readOrderFilters({ status, distributor: id })).toEqual({ ...empty, status, distributor: id });
});
test.each([
  {},
  { status: "__proto__", distributor: "otra-empresa" },
  { status: ["draft", "confirmed"], distributor: [id] },
  { q: ["a", "b"], from: "2026-02-30", to: "ayer", origin: "trazflow" },
])("ignora filtros inválidos o ambiguos: %j", params => {
  expect(readOrderFilters(params)).toEqual(empty);
});

test("lee búsqueda, rango de fechas y origen; un rango invertido se da vuelta", () => {
  expect(readOrderFilters({ q: "  Norte   S.A. ", from: "2026-10-01", to: "2026-10-31", origin: "manual" }))
    .toEqual({ ...empty, q: "Norte S.A.", from: "2026-10-01", to: "2026-10-31", origin: "manual" });
  expect(readOrderFilters({ from: "2026-10-31", to: "2026-10-01" })).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
  expect(readOrderFilters({ q: "x".repeat(300) }).q).toHaveLength(100);
});

test("el contador del panel no incluye la búsqueda y cuenta el rango como un filtro", () => {
  const filters = readOrderFilters({ q: "norte", status: "draft", from: "2026-10-01", to: "2026-10-31", origin: "erp" });
  expect(countPanelFilters(filters)).toBe(3);
  expect(hasOrderFilters(readOrderFilters({ q: "norte" }))).toBe(true);
  expect(hasOrderFilters(readOrderFilters({}))).toBe(false);
});

test("combina filtros con AND sin quitar el alcance de empresa de la consulta", () => {
  const calls: string[][] = [];
  const query = {
    eq(column: string, value: string) { calls.push(["eq", column, value]); return this; },
    gte(column: string, value: string) { calls.push(["gte", column, value]); return this; },
    lte(column: string, value: string) { calls.push(["lte", column, value]); return this; },
  };
  applyOrderFilters(query.eq("company_id", "mi-empresa"), { ...empty, status: "confirmed", distributor: id, from: "2026-10-01", to: "2026-10-31", origin: "manual" });
  expect(calls).toEqual([
    ["eq", "company_id", "mi-empresa"], ["eq", "status", "confirmed"], ["eq", "distributor_id", id],
    ["gte", "estimated_dispatch_date", "2026-10-01"], ["lte", "estimated_dispatch_date", "2026-10-31"],
    ["eq", "source_system", "trazflow"],
  ]);
  calls.length = 0;
  applyOrderFilters(query, { ...empty, status: "", origin: "" });
  expect(calls).toEqual([]);
});

test("la búsqueda ignora mayúsculas y tildes y mira código, código del ERP, distribuidora y observaciones", () => {
  const order = { displayCode: "8F1C4A52", externalId: "SAL-ORD-2026-00012", distributorName: "Almacén del Sur", notes: "Entregar por la tarde" };
  for (const q of ["8f1c", "ord-2026", "almacen", "TARDE", ""]) expect(matchesOrderSearch(order, q)).toBe(true);
  expect(matchesOrderSearch(order, "norte")).toBe(false);
  expect(matchesOrderSearch({ displayCode: "ABC", externalId: null, distributorName: null, notes: null }, "abc")).toBe(true);
});
