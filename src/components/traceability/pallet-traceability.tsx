import { PalletContentList } from "@/components/pallets/content-list";
import Link from "next/link";
import { PalletQrButton } from "@/components/pallets/pallet-qr-button";
import { EventTimeline } from "@/components/traceability/event-timeline";
import { TimelineExportActions } from "@/components/traceability/timeline-export";
import type { TimelineEntry } from "@/lib/traceability/timeline";

import type { PalletTraceability as PalletTraceabilityData } from "@/lib/traceability/types";
import { MapPin, Printer } from "lucide-react";
import { Facts, Panel, PalletStatusBadge } from "@/components/ui/design-system";

type PalletTraceabilityProps = {
  traceability: PalletTraceabilityData;
  timeline: TimelineEntry[];
  canPrint?: boolean;
};

/** Estado actual del pallet y su línea de tiempo unificada (TRZ-57). */
export function PalletTraceability({
  traceability,
  timeline,
  canPrint = true,
}: PalletTraceabilityProps) {
  const { pallet } = traceability;

  return (
    <div className="print-root list-content section-stack">
      <Panel title={`Pallet ${pallet.qrCode}`} description="Identificación y estado actual del pallet."
        aside={<span className="no-print flex flex-wrap items-center gap-2">
          <PalletQrButton pallet={pallet} variant="icon" />
          {canPrint && <Link href={`/dashboard/pallets/print?ids=${pallet.id}`} className="button-secondary button-sm"><Printer aria-hidden="true" />Imprimir etiqueta</Link>}
        </span>}
        footer={<span className="no-print flex w-full flex-wrap items-center justify-between gap-2">
          <span>La ubicación se actualiza desde Ubicaciones.</span>
          <Link href={`/dashboard/locations?pallet=${pallet.id}`} className="button-secondary button-sm"><MapPin aria-hidden="true" />Consultar o actualizar ubicación</Link>
        </span>}>
        <Facts items={[
          { label: "Código QR", value: <span className="code">{pallet.qrCode}</span> },
          { label: "Producto", value: pallet.productName },
          { label: "SKU", value: <span className="code">{pallet.productSku}</span> },
          { label: "Lote", value: <span className="code">{pallet.batchNumber}</span> },
          { label: "Estado actual", value: <PalletStatusBadge status={pallet.status} /> },
          { label: "Ubicación actual", value: pallet.currentLocation ?? <span className="ink-3">Sin ubicación registrada</span> },
        ]} />
        {pallet.contents && pallet.contents.length > 1 && (
          <div className="mt-4 border-t border-[var(--line)] pt-3.5">
            <p className="label mb-1.5">Contenido del pallet</p>
            <PalletContentList items={pallet.contents} />
          </div>
        )}
      </Panel>

      <EventTimeline entries={timeline} action={<TimelineExportActions excelHref={`/dashboard/traceability/export?qr=${encodeURIComponent(pallet.qrCode)}`} />} />
    </div>
  );
}
