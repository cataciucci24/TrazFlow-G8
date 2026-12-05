import { describe, expect, it } from "vitest";
import { getDashboardNavigation } from "./dashboard-navigation";

describe("dashboard navigation", () => {
  it.each([
    ["/dashboard/orders/123/remito", null, "dispatch", "Órdenes de despacho"],
    ["/dashboard/inventory/import", null, "inventory", "Stock"],
    ["/dashboard/inventory/count", null, "inventory", "Conteo de inventario"],
    ["/dashboard/traceability", "lotes", "inventory", "Lotes"],
    ["/dashboard/traceability", null, "inventory", "Pallets"],
    ["/dashboard/warehouses", null, "inventory", "Ubicaciones"],
    ["/dashboard/security", null, "account", "Seguridad personal"],
    ["/dashboard/account/review", null, "account", "Plan y pagos"],
  ])("keeps deep link %s in its area", (path, view, id, label) => {
    const active = getDashboardNavigation("logistics_manager", path!, view).filter((area) => area.active);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(id);
    expect(active[0].items.filter((item) => item.active).map((item) => item.label)).toEqual([label]);
  });

  it("preserves every former manager destination with one account entry", () => {
    const areas = getDashboardNavigation("logistics_manager", "/dashboard");
    expect(areas.filter((area) => area.id !== "account")).toHaveLength(5);
    expect(areas.flatMap((area) => area.items.map((item) => item.href))).toEqual(expect.arrayContaining([
      "/dashboard", ...["orders", "next-orders", "trip-planning", "inventory", "alerts", "pallets", "lots", "stagnant", "operators", "integrations", "inventory/count", "locations", "account", "security"].map((path) => `/dashboard/${path}`),
    ]));
  });

  it.each(["warehouse_operator", "driver_operator"] as const)("does not expose management to %s", (role) => {
    const areas = getDashboardNavigation(role, "/dashboard/security");
    const links = areas.flatMap((area) => area.items.map((item) => item.href));
    expect(links).not.toContain("/dashboard/account");
    expect(links).not.toContain("/dashboard/operators");
    expect(links).not.toContain("/dashboard/integrations");
    expect(areas.find((area) => area.active)?.id).toBe("account");
    if (role === "driver_operator") expect(links).toEqual(["/dashboard/deliveries", "/dashboard/security"]);
    else expect(links).toEqual(expect.arrayContaining(["/dashboard/pallets/armar", "/dashboard/locations", "/dashboard/inventory/count"]));
  });
});
