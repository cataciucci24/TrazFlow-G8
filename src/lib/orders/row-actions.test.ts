import { expect, test } from "vitest";
import { orderRowActions } from "./row-actions";

const base = { id: "20000000-0000-4000-8000-000000000001", status: "draft", source_system: "trazflow", external_id: null, palletIds: [] as string[] };
const labels = (actions: ReturnType<typeof orderRowActions>) => actions.map((action) => action.label);

test("una orden en borrador sin pallets muestra el remito y las acciones de pallets deshabilitadas con su motivo", () => {
  const actions = orderRowActions(base, true);
  expect(labels(actions)).toEqual(["Ver detalle", "Ver remito", "Imprimir etiquetas", "Exportar trazabilidad (Excel)"]);
  expect(actions.slice(1).every((action) => action.disabledReason && !action.href)).toBe(true);
});

test("una orden despachada del ERP con pallets habilita remito, etiquetas, Excel y el reporte al ERP", () => {
  const actions = orderRowActions({ ...base, status: "delivered", source_system: "erp", external_id: "SAL-ORD-2026-00012", palletIds: ["a", "b"] }, true);
  expect(actions.map(({ label, href, download }) => ({ label, href, download }))).toEqual([
    { label: "Ver detalle", href: `/dashboard/orders/${base.id}`, download: undefined },
    { label: "Ver remito", href: `/dashboard/orders/${base.id}/remito`, download: undefined },
    { label: "Imprimir etiquetas", href: "/dashboard/pallets/print?ids=a,b", download: undefined },
    { label: "Exportar trazabilidad (Excel)", href: `/dashboard/traceability/export?orden=${base.id}`, download: true },
    { label: "Ver reporte al ERP", href: "/dashboard/integrations?tab=actividad&q=SAL-ORD-2026-00012", download: undefined },
  ]);
});

test("otros roles solo ven el detalle y el remito; más de 60 pallets imprime los primeros 60", () => {
  expect(labels(orderRowActions({ ...base, status: "confirmed", palletIds: ["a"] }, false))).toEqual(["Ver detalle", "Ver remito"]);
  const many = Array.from({ length: 61 }, (_, index) => `p${index}`);
  const print = orderRowActions({ ...base, palletIds: many }, true)[2];
  expect(print.label).toBe("Imprimir etiquetas (primeros 60)");
  expect(print.href!.split("=")[1].split(",")).toHaveLength(60);
});
