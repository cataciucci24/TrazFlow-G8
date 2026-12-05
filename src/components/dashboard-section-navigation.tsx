"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { getDashboardNavigation } from "@/lib/dashboard-navigation";
import type { UserRole } from "@/lib/types";

export function DashboardSectionNavigation({ role }: { role: UserRole }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const area = getDashboardNavigation(role, pathname, params.get("view")).find((entry) => entry.active);
  if (!area || (area.items.length < 2 && area.id !== "account")) return null;

  return <div className="no-print mb-7 space-y-3">
    <p className="text-xs font-bold tracking-wide text-[var(--muted)]">{area.label}</p>
    <nav aria-label={`Secciones de ${area.label.toLocaleLowerCase("es-AR")}`} className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
      {area.items.map((item) => <Link key={item.href} href={item.href} aria-current={item.active ? "page" : undefined}
        className={`inline-flex min-h-11 items-center rounded-xl border px-4 py-2 text-sm font-semibold transition-colors ${item.active ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-hover)]" : "border-transparent text-[var(--muted)] hover:bg-stone-100 hover:text-stone-950"}`}>
        {item.label}
      </Link>)}
    </nav>
  </div>;
}
