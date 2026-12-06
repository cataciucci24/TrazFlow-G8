import Link from "next/link";

import { integrationTabHref } from "@/lib/erp-integration/filters";
import { INTEGRATION_TAB_LABELS, INTEGRATION_TABS, type IntegrationTab } from "@/lib/erp-integration/types";

/**
 * Pestañas del panel de integración (Resumen · Actividad · Configuración). Navegación por query param, como en
 * Trazabilidad: funciona sin JavaScript y la URL se puede compartir. `failed` marca la pestaña Actividad cuando hay
 * reportes fallidos, para que no pasen desapercibidos desde el resumen.
 */
export function IntegrationTabs({ active, failed = 0 }: { active: IntegrationTab; failed?: number }) {
  return (
    <nav className="tabs" aria-label="Secciones de la integración con el ERP">
      {INTEGRATION_TABS.map((tab) => (
        <Link
          key={tab}
          href={integrationTabHref(tab)}
          aria-current={active === tab ? "page" : undefined}
          className="tab gap-1.5"
        >
          {INTEGRATION_TAB_LABELS[tab]}
          {tab === "actividad" && failed > 0 ? (
            <span className="rounded-full bg-[var(--critical-soft)] px-1.5 text-[11px] font-semibold text-[var(--critical)]">
              {failed}<span className="sr-only"> reportes fallidos</span>
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
