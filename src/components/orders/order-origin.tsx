import { formatSyncedAt } from "@/components/erp/erp-origin";

/** Origen de una orden, sin pill (rediseño): "ERP" con su código y la última sincronización, o "Manual". */
export function OrderOrigin({ sourceSystem, externalId, syncedAt }: {
  sourceSystem?: string | null;
  externalId?: string | null;
  syncedAt?: string | null;
}) {
  if (sourceSystem !== "erp") return <span className="origin-manual">Manual</span>;
  return (
    <span className="origin-cell">
      <span className="origin-main"><b>ERP</b>{externalId ? <span className="code" title="Identificador en el ERP">{externalId}</span> : null}</span>
      {syncedAt ? <span className="origin-sync">Sincronizado {formatSyncedAt(syncedAt)}</span> : null}
    </span>
  );
}
