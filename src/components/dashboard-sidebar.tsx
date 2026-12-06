"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import {
  Bell, Boxes, CalendarClock, ChevronRight, ClipboardCheck, ClipboardList, Home, LogOut, MapPin, Menu, Package,
  PackagePlus, Plug, Route, ScanLine, ShieldCheck, Tag, TriangleAlert, Truck, User, Users, X,
} from "lucide-react";

import { LogoutButton } from "@/components/logout-button";
import { BrandLogo } from "@/components/brand-mark";
import type { UserRole } from "@/lib/types";
import type { CompanyPlanResult } from "@/lib/plans/types";

type DashboardSidebarProps = { role: UserRole; companyPlan?: CompanyPlanResult | null };

const roleDetails = {
  logistics_manager: { label: "Logística" },
  warehouse_operator: { label: "Depósito" },
  driver_operator: { label: "Chofer" },
} as const;

// Un ícono propio por sección, como en el prototipo del rediseño.
const iconProps = { size: 17, strokeWidth: 1.75, "aria-hidden": true } as const;

export function DashboardSidebar({ role, companyPlan }: DashboardSidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const roleDetail = roleDetails[role];

  // Also close on browser history / query-string navigation and desktop resize.
  useEffect(() => {
    dialogRef.current?.close();
  }, [pathname, searchParams]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => {
      if (desktop.matches) dialogRef.current?.close();
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [menuOpen]);

  const closeMenu = () => dialogRef.current?.close();
  const isOrders = pathname.startsWith("/dashboard/orders");
  const traceabilityShowsLots = pathname.startsWith("/dashboard/traceability") && searchParams.get("view") === "lotes";
  const isPallets = pathname.startsWith("/dashboard/pallets") || (pathname.startsWith("/dashboard/traceability") && !traceabilityShowsLots);
  const isLots = pathname.startsWith("/dashboard/lots") || traceabilityShowsLots;
  const isInventory = pathname.startsWith("/dashboard/inventory") && !pathname.startsWith("/dashboard/inventory/count");
  const isAlerts = pathname.startsWith("/dashboard/alerts");
  const isStagnant = pathname.startsWith("/dashboard/stagnant");
  const detailTitle = role === "warehouse_operator" ? "Confirmar despacho" : "Órdenes de despacho";

  const links = role === "logistics_manager"
    ? [
        { href: "/dashboard", label: "Inicio", icon: <Home {...iconProps} />, active: pathname === "/dashboard" },
        { href: "/dashboard/orders", label: "Órdenes de despacho", icon: <ClipboardList {...iconProps} />, active: isOrders },
        { href: "/dashboard/next-orders", label: "Próximos pedidos", icon: <CalendarClock {...iconProps} />, active: pathname.startsWith("/dashboard/next-orders") },
        { href: "/dashboard/trip-planning", label: "Planificación de viajes", icon: <Route {...iconProps} />, active: pathname.startsWith("/dashboard/trip-planning") },
        { href: "/dashboard/inventory", label: "Stock", icon: <Boxes {...iconProps} />, active: isInventory },
        { href: "/dashboard/alerts", label: "Alertas", icon: <Bell {...iconProps} />, active: isAlerts },
        { href: "/dashboard/pallets", label: "Pallets", icon: <Package {...iconProps} />, active: isPallets },
        { href: "/dashboard/lots", label: "Lotes", icon: <Tag {...iconProps} />, active: isLots },
        { href: "/dashboard/stagnant", label: "Mercadería inmovilizada", icon: <TriangleAlert {...iconProps} />, active: isStagnant },
        { href: "/dashboard/operators", label: "Operadores", icon: <Users {...iconProps} />, active: pathname.startsWith("/dashboard/operators") },
        { href: "/dashboard/integrations", label: "Integración ERP", icon: <Plug {...iconProps} />, active: pathname.startsWith("/dashboard/integrations") },
      ]
    : role === "driver_operator"
      ? [{ href: "/dashboard/deliveries", label: "Mis entregas", icon: <Truck {...iconProps} />, active: pathname.startsWith("/dashboard/deliveries") }]
      : [{ href: "/dashboard", label: detailTitle, icon: <ScanLine {...iconProps} />, active: pathname === "/dashboard" || pathname.startsWith("/dashboard/orders/") }];

  if (role === "warehouse_operator") links.push({ href: "/dashboard/pallets/armar", label: "Armar pallet", icon: <PackagePlus {...iconProps} />, active: pathname.startsWith("/dashboard/pallets/armar") });

  if (role !== "driver_operator") links.push({ href: "/dashboard/inventory/count", label: "Conteo de inventario", icon: <ClipboardCheck {...iconProps} />, active: pathname.startsWith("/dashboard/inventory/count") });

  if (role !== "driver_operator") links.push({ href: "/dashboard/locations", label: "Ubicaciones", icon: <MapPin {...iconProps} />, active: pathname.startsWith("/dashboard/locations") });

  const navigation = (
    <nav className="nav" aria-label="Navegación principal">
      <p className="nav-kicker">Navegación</p>
      <ul className="nav-list">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} onNavigate={closeMenu} aria-current={link.active ? "page" : undefined} className="nav-item">
              <span className="nav-icon">{link.icon}</span>
              <span>{link.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );

  const account = (
    <div className="account-foot">
      <p className="nav-kicker account-kicker">Tu cuenta</p>
      {role === "logistics_manager" ? <Link href="/dashboard/account" onNavigate={closeMenu}
        aria-current={pathname.startsWith("/dashboard/account") ? "page" : undefined}
        aria-label="Tu cuenta: ver plan de la empresa" className="account-card">
        <span className="account-avatar"><User aria-hidden="true" /></span>
        <span className="account-main">
          <span className="account-role">{roleDetail.label}</span>
          <span className="account-plan">{companyPlan?.available ? companyPlan.plan ? `Plan actual: ${companyPlan.plan.name}` : "Sin plan asignado" : "Plan no disponible"}</span>
          <span className="account-cta">Cuenta y plan</span>
        </span>
        <ChevronRight className="account-chevron" aria-hidden="true" />
      </Link> : <div className="account-card account-card-static">
        <span className="account-avatar"><User aria-hidden="true" /></span>
        <span className="account-main">
          <span className="account-role">{roleDetail.label}</span>
          <span className="account-plan">Rol activo</span>
        </span>
      </div>}
      <div className="account-links">
        <Link href="/dashboard/security" onNavigate={closeMenu} aria-current={pathname === "/dashboard/security" ? "page" : undefined} className="account-action"><ShieldCheck aria-hidden="true" /> Seguridad personal</Link>
        <LogoutButton className="account-action">
          <LogOut aria-hidden="true" /> Cerrar sesión
        </LogoutButton>
      </div>
    </div>
  );

  return (
    <>
      <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface)] px-5 lg:hidden">
        <button type="button" aria-expanded={menuOpen} aria-controls="dashboard-mobile-menu" aria-haspopup="dialog"
          className="button-secondary gap-2"
          onClick={() => { dialogRef.current?.showModal(); setMenuOpen(true); }}>
          <Menu aria-hidden="true" /> Menú
        </button>
        <Link href="/dashboard" aria-label="TrazFlow, inicio" className="rounded-lg"><BrandLogo /></Link>
      </header>
      <aside className="sticky top-0 hidden h-dvh w-[288px] shrink-0 flex-col border-r border-[var(--line)] bg-[var(--surface)] lg:flex">
        <div className="flex h-[76px] shrink-0 items-center border-b border-[var(--line)] px-6">
          <Link href="/dashboard" aria-label="TrazFlow, inicio" className="rounded-lg"><BrandLogo /></Link>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{navigation}</div>
          {account}
        </div>
      </aside>
      <dialog ref={dialogRef} id="dashboard-mobile-menu" aria-labelledby="dashboard-menu-title" aria-modal="true"
        onClose={() => setMenuOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) closeMenu(); }}
        className="dashboard-mobile-menu fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-[min(288px,86%)] max-w-none overflow-hidden border-0 border-r border-[var(--line)] bg-[var(--surface)] p-0 text-[var(--ink)] shadow-[var(--shadow-pop)] backdrop:bg-[rgb(23_19_15/0.42)]">
        <div className="flex h-full flex-col">
          {/* Sin logo: en pantallas chicas ya está en la barra superior, que sigue visible detrás del menú. */}
          <div className="flex min-h-[76px] shrink-0 items-center border-b border-[var(--line)] px-3">
            <button type="button" autoFocus onClick={closeMenu} aria-label="Cerrar menú" className="button-ghost button-icon">
              <X aria-hidden="true" />
            </button>
          </div>
          <h2 id="dashboard-menu-title" className="sr-only">Menú de navegación de TrazFlow</h2>
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{navigation}</div>
            {account}
          </div>
        </div>
      </dialog>
    </>
  );
}

