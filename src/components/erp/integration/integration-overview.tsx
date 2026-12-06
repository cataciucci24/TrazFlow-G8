import Link from "next/link";

import { formatSyncedAt } from "@/components/erp/erp-origin";
import { getErpClient } from "@/lib/erp";
import { ERP_OPERATION_LABELS, ERP_OPTIONAL_OPERATIONS, type ErpCapabilities } from "@/lib/erp/types";
import { checkErpHealth } from "@/lib/erp-integration/health";
import { integrationStatusCards } from "@/lib/erp-integration/status";
import type { IntegrationSummary } from "@/lib/erp-integration/types";

/**
 * Resumen de la integración (TRZ-112): tres tarjetas (Conexión, Sincronización, Reportes al ERP).
 * Cada tarjeta es un link adonde se resuelve lo que muestra (ver integrationStatusCards). Componente de servidor
 * asíncrono: va dentro de <Suspense> para que el healthcheck (red hacia el ERP) no bloquee el resto del panel.
 */
export async function IntegrationOverview({ companyId, summary, staleAfterHours }: {
  companyId: string;
  summary: IntegrationSummary;
  staleAfterHours: number;
}) {
  const health = await checkErpHealth({ getClient: () => getErpClient(companyId) });
  const now = new Date();
  const cards = integrationStatusCards({ health, summary, staleAfterHours, now, formatDate: formatSyncedAt });

  return (
    <section aria-label="Estado de la integración">
      <ul className="grid gap-3 md:grid-cols-3">
        {cards.map((card) => (
          <li key={card.key}>
            <Link href={card.href} className={`status-card ${card.tone ? `status-card-${card.tone}` : ""}`}>
              <span className="status-card-title">{card.label}</span>
              <span className="status-card-status">{card.value}</span>
              {card.details.map((detail) => <span key={detail} className="status-card-detail">{detail}</span>)}
              <span className="status-card-cta">{card.cta} <span aria-hidden="true">→</span></span>
            </Link>
          </li>
        ))}
      </ul>
      {health.status === "ok" && health.capabilities ? <CapabilityList provider={health.provider} capabilities={health.capabilities} /> : null}
    </section>
  );
}

/** Qué operaciones opcionales del contrato soporta el ERP conectado (TRZ-121). Lo no soportado queda como "no aplica". */
function CapabilityList({ provider, capabilities }: { provider: string; capabilities: ErpCapabilities }) {
  const unsupported = ERP_OPTIONAL_OPERATIONS.filter((operation) => !capabilities[operation]);
  if (!unsupported.length) return null;
  return (
    <details className="panel mt-3 p-4 text-[13px]">
      <summary className="cursor-pointer font-semibold text-[var(--ink)]">
        Qué soporta {provider} ({ERP_OPTIONAL_OPERATIONS.length - unsupported.length} de {ERP_OPTIONAL_OPERATIONS.length} operaciones opcionales)
      </summary>
      <p className="mt-2 text-[var(--ink-2)]">
        Siempre se verifica la conexión y se sincronizan depósitos, productos, lotes y stock. Lo que el ERP no soporta no se
        le envía: queda como «no aplica», sin reintentos.
      </p>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {ERP_OPTIONAL_OPERATIONS.map((operation) => (
          <li key={operation} className={capabilities[operation] ? "text-[var(--ink)]" : "text-[var(--ink-3)]"}>
            <span aria-hidden="true">{capabilities[operation] ? "✓" : "—"}</span>{" "}
            {ERP_OPERATION_LABELS[operation]}
            <span className="sr-only">{capabilities[operation] ? ": soportada" : ": no aplica"}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function IntegrationOverviewFallback() {
  return (
    <section className="panel p-4 sm:p-5" aria-busy="true">
      <p role="status" className="text-sm text-[var(--ink-3)]">Verificando la conexión con el ERP…</p>
    </section>
  );
}
