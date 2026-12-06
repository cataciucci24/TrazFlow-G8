"use client";

import { InlineAlert } from "@/components/ui/design-system";

import { useState, useTransition } from "react";

import { ConfirmationDialog } from "@/components/ui/modal";
import { confirmDispatchOrder } from "@/lib/orders/actions";
import type { ConfirmDispatchResult } from "@/lib/orders/actions";

type ConfirmDispatchButtonProps = {
  orderId: string;
  missingPalletsCount: number;
  /**
   * TRZ-100: motivo por el que lo armado no coincide con lo pedido (mismatchSummary), o null. Solo adelanta el
   * aviso: la validación real la hace confirm_dispatch_order.
   */
  quantityMismatch?: string | null;
  /** Código visible de la orden para la confirmación (si no, el id). */
  orderCode?: string;
};

export function ConfirmDispatchButton({
  orderId,
  missingPalletsCount,
  quantityMismatch = null,
  orderCode,
}: ConfirmDispatchButtonProps) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ConfirmDispatchResult | null>(null);
  const [isPending, startTransition] = useTransition();

  const isBlocked = missingPalletsCount > 0 || Boolean(quantityMismatch);
  const isSuccess = result?.outcome === "confirmed";

  const handleConfirm = () => {
    if (isPending || isBlocked || isSuccess) return;
    setResult(null);
    startTransition(async () => {
      try {
        const confirmResult = await confirmDispatchOrder(orderId);
        setResult(confirmResult);
        if (confirmResult.outcome === "confirmed") setOpen(false);
      } catch {
        setResult({ outcome: "error", message: "No se pudo confirmar el despacho. Intentá nuevamente." });
      }
    });
  };

  return (
    // En el celular queda fija abajo, como barra de acción, para confirmar sin volver a subir.
    <div className="panel confirm-bar space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="panel-title">
            Confirmar despacho
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-3)]">
            {missingPalletsCount > 0
              ? `Faltan validar ${missingPalletsCount} pallet(s) para poder confirmar.`
              : quantityMismatch
                ? `${quantityMismatch} No se puede confirmar hasta que coincida.`
                : "La carga fue validada. Confirmá para dar por salida la mercadería."}
          </p>
        </div>

        <button
          type="button"
          disabled={isPending || isBlocked || isSuccess} aria-busy={isPending}
          onClick={() => { setResult(null); setOpen(true); }}
          className="button-primary confirm-action"
        >
          {isPending ? "Confirmando..." : "Confirmar despacho"}
        </button>
      </div>

      <ConfirmationDialog open={open} onClose={() => setOpen(false)} onConfirm={handleConfirm}
        title="Confirmar despacho"
        description={<>Vas a confirmar la salida de la orden <strong className="break-all font-mono">{orderCode ?? orderId}</strong>. La mercadería quedará en tránsito. Esta interfaz no permite deshacer el despacho.</>}
        confirmLabel="Confirmar despacho" busy={isPending} blocked={isBlocked || isSuccess}
        error={result && !isSuccess ? result.message : null} />
      {result && !open && (
        <InlineAlert variant={isSuccess ? "success" : "danger"}>{result.message}</InlineAlert>
      )}
    </div>
  );
}
