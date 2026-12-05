import type { UserRole } from "@/lib/types";

export type NavigationItem = { href: string; label: string; active: boolean };
export type NavigationArea = NavigationItem & {
  id: "home" | "dispatch" | "inventory" | "monitoring" | "company" | "account";
  description: string;
  items: NavigationItem[];
};

/** Shared by the drawer and local navigation, including legacy deep links. */
export function getDashboardNavigation(role: UserRole, pathname: string, view: string | null = null): NavigationArea[] {
  const within = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const item = (path: string, label: string, active = within(`/dashboard/${path}`)): NavigationItem => ({ href: `/dashboard/${path}`, label, active });
  const area = (id: NavigationArea["id"], label: string, description: string, items: NavigationItem[]): NavigationArea => ({
    id, label, description, href: items[0].href, active: items.some((entry) => entry.active), items,
  });
  const locations = item("locations", "Ubicaciones", within("/dashboard/locations") || within("/dashboard/warehouses") || (role === "warehouse_operator" && within("/dashboard/traceability")));
  const count = item("inventory/count", "Conteo de inventario");
  const security = item("security", "Seguridad personal");
  const account = area("account", "Mi cuenta", role === "logistics_manager" ? "Plan, pagos y seguridad" : "Datos personales y seguridad", [
    ...(role === "logistics_manager" ? [item("account", "Plan y pagos")] : []), security,
  ]);

  if (role === "driver_operator") return [area("dispatch", "Mis entregas", "Recorridos y confirmaciones", [item("deliveries", "Mis entregas")]), account];
  if (role === "warehouse_operator") return [
    area("dispatch", "Confirmar despacho", "Órdenes y validación de carga", [{ href: "/dashboard", label: "Confirmar despacho", active: pathname === "/dashboard" || within("/dashboard/orders") }]),
    area("inventory", "Inventario", "Armado, ubicaciones y conteos", [item("pallets/armar", "Armar pallet"), locations, count]),
    account,
  ];

  const traceability = within("/dashboard/traceability");
  return [
    area("home", "Inicio", "Resumen de la operación", [{ href: "/dashboard", label: "Inicio", active: pathname === "/dashboard" }]),
    area("dispatch", "Despachos", "Órdenes, pedidos y viajes", [item("orders", "Órdenes de despacho"), item("next-orders", "Próximos pedidos"), item("trip-planning", "Planificación de viajes")]),
    area("inventory", "Inventario", "Stock, pallets, lotes y ubicaciones", [
      item("inventory", "Stock", within("/dashboard/inventory") && !within("/dashboard/inventory/count")),
      item("pallets", "Pallets", within("/dashboard/pallets") || (traceability && view !== "lotes")),
      item("lots", "Lotes", within("/dashboard/lots") || (traceability && view === "lotes")),
      locations, count,
    ]),
    area("monitoring", "Seguimiento", "Alertas y mercadería inmovilizada", [item("alerts", "Alertas"), item("stagnant", "Mercadería inmovilizada")]),
    area("company", "Empresa", "Operadores e integración ERP", [item("operators", "Operadores", within("/dashboard/operators") || within("/dashboard/access-requests")), item("integrations", "Integración ERP")]),
    account,
  ];
}
