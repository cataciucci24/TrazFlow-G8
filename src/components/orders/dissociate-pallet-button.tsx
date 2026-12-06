"use client";

import { useFeedback } from "@/components/ui/feedback";

import { useState, useTransition } from "react";

import { ConfirmationDialog } from "@/components/ui/modal";
import { dissociatePallet } from "@/lib/orders/actions";

type DissociatePalletButtonProps = {
  orderId: string;
  palletId: string;
  disabled: boolean;
  /** Para nombrar el pallet en la confirmación en vez del id interno. */
  qrCode?: string;
};

export function DissociatePalletButton({
  orderId,
  palletId,
  disabled,
  qrCode,
}: DissociatePalletButtonProps) {
  const notify = useFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleClick = () => {
    if (disabled || isPending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await dissociatePallet(orderId, palletId);
        if (result.outcome !== "dissociated") {
          setError(result.message);
        } else {
          notify(result.message);
          setOpen(false);
        }
      } catch {
        setError("No se pudo quitar el pallet. Intentá nuevamente.");
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={disabled || isPending}
        onClick={() => { setError(null); setOpen(true); }}
        className="button-danger"
      >
        {isPending ? "Quitando..." : "Quitar"}
      </button>
      {/* La base no deja quitar un pallet que depósito ya validó (escaneó) para el despacho: se explica en vez de solo deshabilitar. */}
      {disabled ? <p className="meta text-right">Ya validado en depósito</p> : null}
      <ConfirmationDialog open={open} onClose={() => setOpen(false)} onConfirm={handleClick}
        title="Quitar pallet de la orden"
        description={<>Vas a quitar el pallet <strong className="break-all font-mono">{qrCode ?? palletId}</strong> de la orden. El pallet volverá a depósito; no se elimina. Podés volver a asociarlo mientras la orden admita cambios.</>}
        confirmLabel="Quitar pallet" danger busy={isPending} blocked={disabled} error={error} />
    </div>
  );
}
