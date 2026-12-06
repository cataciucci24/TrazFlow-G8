import Link from "next/link";

import { EventTimeline } from "@/components/traceability/event-timeline";
import { TimelineExportActions } from "@/components/traceability/timeline-export";
import { EmptyState, Facts, Panel, PalletStatusBadge, SectionHeader } from "@/components/ui/design-system";
import type { TimelineEntry } from "@/lib/traceability/timeline";
import type { LotTraceability as LotTraceabilityData } from "@/lib/traceability/types";

const DATE_FORMATTER = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeZone: "UTC" });

type LotTraceabilityProps = {
  lots: LotTraceabilityData[];
  /** TRZ-58: línea de tiempo de cada lote (todos sus pallets juntos), por batchId. */
  timelines: Record<string, TimelineEntry[]>;
};

/**
 * Uno o más lotes (puede haber más de uno si distintos productos comparten el número de lote), con sus pallets
 * y una sola línea de tiempo que junta los eventos de todos ellos (TRZ-58).
 */
export function LotTraceability({ lots, timelines }: LotTraceabilityProps) {
  return (
    <div className="print-root list-content section-stack">
      {lots.map((lot) => (
        <div key={lot.batchId} className="list-content section-stack">
          <Panel title={`Lote ${lot.batchNumber}`} description="Identificación, vencimiento y pallets asociados.">
            <Facts items={[
              { label: "Producto", value: lot.productName },
              { label: "SKU", value: <span className="code">{lot.productSku}</span> },
              { label: "Vencimiento", value: lot.expirationDate ? DATE_FORMATTER.format(new Date(`${lot.expirationDate}T00:00:00Z`)) : "Sin definir" },
              { label: "Pallets asociados", value: lot.pallets.length },
            ]} />
          </Panel>

          {lot.pallets.length === 0 ? (
            <div className="surface"><EmptyState title="Lote sin pallets" description="Los pallets registrados para este lote aparecerán acá con su recorrido." /></div>
          ) : (
            <>
              <section className="section-stack">
                <SectionHeader title="Pallets del lote" description="Estado y ubicación actual de cada pallet." />
                <ul className="panel divide-y divide-[var(--line)] text-[13px]">
                  {lot.pallets.map(({ pallet }) => (
                    <li key={pallet.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
                      <Link href={`/dashboard/traceability?qr=${encodeURIComponent(pallet.qrCode)}`} className="table-action code min-w-0 break-all">
                        {pallet.qrCode}
                      </Link>
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-[var(--ink-2)]">{pallet.currentLocation ?? "Sin ubicación registrada"}</span>
                        <PalletStatusBadge status={pallet.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              <EventTimeline
                entries={timelines[lot.batchId] ?? []}
                showPallet
                description="Eventos de todos los pallets del lote, en orden cronológico. Horarios de Argentina."
                action={<TimelineExportActions excelHref={`/dashboard/traceability/export?lote=${encodeURIComponent(lot.batchNumber)}`} />}
              />
            </>
          )}
        </div>
      ))}
    </div>
  );
}
