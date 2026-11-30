"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/modal";
import { InlineAlert } from "@/components/ui/design-system";
import { updateLocationCapacity } from "@/lib/locations/actions";
import { parseCapacity } from "@/lib/locations/capacity";
import type { WarehouseLocation } from "@/lib/locations/types";

export function CapacityEditor({ location, count, onClose }: { location: WarehouseLocation; count: number; onClose: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(location.capacity === null ? "" : String(location.capacity));
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const capacity = parseCapacity(value);
  const belowOccupancy = capacity !== null && capacity !== undefined && capacity < count;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || capacity === undefined || (belowOccupancy && !confirmed)) return;
    const form = new FormData();
    form.set("locationId", location.id);
    form.set("capacity", value);
    form.set("expectedCapacity", location.capacity === null ? "" : String(location.capacity));
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateLocationCapacity({ error: null, success: null }, form);
        if (result.error) { setError(result.error); return; }
        router.refresh(); onClose();
      } catch { setError("No se pudo confirmar el cambio. Actualizá los datos antes de reintentar."); }
    });
  }
  return <Modal open onClose={onClose} title={`Editar capacidad · ${location.code}`} busy={pending}>
    <form onSubmit={submit} className="space-y-4">
      <p>Ocupación actual: <strong>{count} pallets</strong>. La capacidad es orientativa.</p>
      <label className="form-label">Capacidad máxima (pallets, opcional)<input type="number" min="1" max="2147483647" step="1" className="form-control mt-2" value={value} disabled={pending} onChange={(e) => { setValue(e.target.value); setConfirmed(false); setError(null); }} /></label>
      <p className="text-sm">Dejá el campo vacío para quitar la capacidad.</p>
      {belowOccupancy && <InlineAlert variant="danger"><label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Confirmo que la capacidad será menor que los {count} pallets actuales.</label></InlineAlert>}
      {error && <InlineAlert variant="danger">{error}</InlineAlert>}
      <div className="flex gap-3"><button className="button-primary" disabled={pending || capacity === undefined || (belowOccupancy && !confirmed)}>{pending ? "Guardando…" : "Guardar capacidad"}</button><button type="button" className="button-secondary" disabled={pending} onClick={onClose}>Cancelar</button></div>
    </form>
  </Modal>;
}
