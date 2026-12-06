"use client";

import { useActionState, useId, useMemo, useState } from "react";
import { MapPin, Search } from "lucide-react";

import { actionErrorMessage } from "@/components/ui/feedback-messages";
import { Badge, EmptyState, InlineAlert } from "@/components/ui/design-system";
import { DismissibleNotice } from "@/components/ui/dismissible-notice";
import { associatePallets, type AssociatePalletsState } from "@/lib/orders/actions";
import { PALLET_STATUS_LABELS } from "@/lib/pallets/labels";
import { formatPalletLocation } from "@/lib/locations/format";
import type { Pallet } from "@/lib/types";
import type { BatchPickingPolicy } from "@/lib/erp/types";
import { BATCH_PICKING_POLICY_LABELS, suggestedPalletIds } from "@/lib/pallets/picking";

type AssociatePalletsFormProps = {
  orderId: string;
  /** Pallets en depósito, ya ordenados por la regla de salida del ERP si la hay. */
  pallets: Pallet[];
  /** TRZ-65: regla de salida del ERP. Con valor, se marca el pallet sugerido de cada producto. */
  pickingPolicy?: BatchPickingPolicy | null;
  /** Se muestra cuando no hay pallets (p. ej. "Armar pallet"). */
  emptyAction?: React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
};

const INITIAL_STATE: AssociatePalletsState = { error: null, success: null };

function normalize(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function formatDate(iso: string) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Productos del pallet en una línea: uno solo o "Producto A + 2 más" para los mixtos. */
function contentLabel(pallet: Pallet) {
  const contents = pallet.contents ?? [];
  if (contents.length <= 1) return `${pallet.productName} (${pallet.productSku}) · lote ${pallet.batchNumber}`;
  return contents.map((item) => `${item.productName} (${item.productSku}) · lote ${item.batchNumber}`).join(" + ");
}

/**
 * Lista de pallets disponibles para asociar a una orden (rediseño): buscador, selección múltiple y un botón en el pie.
 * La selección se envía en campos ocultos, así que buscar no descarta lo que ya marcaste.
 */
export function AssociatePalletsForm({
  orderId, pallets, pickingPolicy = null, emptyAction, emptyTitle = "Sin pallets disponibles",
  emptyDescription = "No hay pallets en depósito disponibles para incorporar a esta orden.",
}: AssociatePalletsFormProps) {
  const suggested = useMemo(() => (pickingPolicy ? suggestedPalletIds(pallets) : new Set<string>()), [pickingPolicy, pallets]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const [state, formAction, isPending] = useActionState(associatePallets.bind(null, orderId), INITIAL_STATE);

  // Lo ya asociado (o tomado por otra orden) desaparece de la lista: no se cuenta ni se reenvía.
  const available = new Set(pallets.map((pallet) => pallet.id));
  const selected = selectedIds.filter((id) => available.has(id));
  const needle = normalize(query.trim());
  const visible = needle
    ? pallets.filter((pallet) => normalize(`${pallet.qrCode} ${contentLabel(pallet)}`).includes(needle))
    : pallets;

  function toggle(id: string, checked: boolean) {
    setSelectedIds((current) => (checked ? [...current, id] : current.filter((value) => value !== id)));
  }

  return (
    <form action={formAction} className="pick-form">
      {selected.map((id) => <input key={id} type="hidden" name="palletIds" value={id} />)}
      <div className="pick-form-body">
        {state.error ? <InlineAlert variant="danger">{actionErrorMessage(state.error)}</InlineAlert> : null}
        {state.success ? <InlineAlert variant="success">{state.success}</InlineAlert> : null}
        {pickingPolicy && pallets.length > 0 ? (
          <DismissibleNotice label="Cerrar aviso sobre el pallet sugerido">
            Según tu ERP: {BATCH_PICKING_POLICY_LABELS[pickingPolicy]}. Te marcamos el pallet sugerido de cada producto; podés elegir otro.
          </DismissibleNotice>
        ) : null}

        {pallets.length === 0 ? (
          <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
        ) : <>
          <div className="list-toolbar-search">
            <Search aria-hidden="true" className="list-toolbar-search-icon" />
            <label htmlFor={searchId} className="sr-only">Buscar por código QR, producto o lote</label>
            <input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
              placeholder="Código QR, producto o lote" className="list-toolbar-input"
              onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
          </div>
          {visible.length === 0 ? (
            <p className="order-note-empty" role="status">Ningún pallet coincide con &quot;{query.trim()}&quot;.</p>
          ) : (
            <ul className="pick-list" aria-label="Pallets disponibles">
              {visible.map((pallet) => {
                const checked = selected.includes(pallet.id);
                return (
                  <li key={pallet.id}>
                    <label className="pick-item" data-selected={checked || undefined}>
                      <input type="checkbox" className="form-check" checked={checked} disabled={isPending}
                        onChange={(event) => toggle(pallet.id, event.target.checked)} />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="code text-xs font-semibold text-[var(--ink)]">{pallet.qrCode}</span>
                          {suggested.has(pallet.id) ? <Badge tone="success">Sugerido</Badge> : null}
                        </span>
                        <span className="line-meta block">
                          {contentLabel(pallet)}
                          {pallet.batchExpirationDate ? ` · vence ${formatDate(pallet.batchExpirationDate)}` : ""}
                        </span>
                        <span className="line-meta flex items-center gap-1">
                          <MapPin aria-hidden="true" className="size-3 shrink-0" />
                          <span className="sr-only">Ubicación: </span>
                          <span className={`code break-all ${pallet.location ? "" : "ink-3"}`}>{formatPalletLocation(pallet.location)}</span>
                        </span>
                      </span>
                      <span className="meta shrink-0">{PALLET_STATUS_LABELS[pallet.status]}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </>}
      </div>
      {pallets.length > 0 ? (
        <div className="panel-foot">
          <span aria-live="polite">
            {selected.length > 0 ? `${selected.length} seleccionado${selected.length === 1 ? "" : "s"} · ` : ""}
            {visible.length} de {pallets.length} {pallets.length === 1 ? "pallet" : "pallets"}
          </span>
          <button type="submit" disabled={isPending || selected.length === 0} aria-busy={isPending} className="button-primary button-sm">
            {isPending ? "Asociando..." : "Asociar pallets seleccionados"}
          </button>
        </div>
      ) : null}
    </form>
  );
}
