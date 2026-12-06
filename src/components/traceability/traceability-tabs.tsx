import Link from "next/link";

/** Navegación por query param, consistente con el resto de la búsqueda GET de esta página. */
export function TraceabilityTabs({ active }: { active: "pallets" | "lotes" }) {
  return (
    <nav className="flex gap-2 border-b border-[var(--line)]" aria-label="Ver seguimiento por pallet o por lote">
      <Tab href="/dashboard/traceability" active={active === "pallets"}>Pallets</Tab>
      <Tab href="/dashboard/traceability?view=lotes" active={active === "lotes"}>Lotes</Tab>
    </nav>
  );
}

function Tab({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`min-h-11 border-b-2 px-4 py-3 text-sm font-bold transition-colors ${active ? "border-[var(--brand)] text-[var(--brand)]" : "border-transparent text-[var(--ink-3)] hover:text-[var(--ink)]"}`}
    >
      {children}
    </Link>
  );
}
