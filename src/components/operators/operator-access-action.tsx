"use client";

import { useActionState, useState } from "react";
import { restoreOperatorAccess, revokeOperatorAccess } from "@/lib/operators/actions";
import { hasActiveDeliveryAssignments, type CompanyOperator } from "@/lib/operators/types";

/** TRZ-38: revocar el acceso de un operador activo o restaurarlo si estaba revocado. */
export function OperatorAccessAction({ operator }: { operator: CompanyOperator }) {
  const revoked = operator.revokedAt !== null;
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState(revoked ? restoreOperatorAccess : revokeOperatorAccess, { error: null });

  return (
    <div className="space-y-3">
      {!confirming ? (
        // Mismo ancho en ambos botones para que queden centrados entre filas; restaurar va sin borde.
        <button type="button" className={`${revoked ? "button-ghost" : "button-secondary"} button-sm w-[10.5rem] whitespace-nowrap`} onClick={() => setConfirming(true)}>
          {!revoked && <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4 text-[var(--ink-3)]" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round"><path d="M5 10h10" /></svg>}
          {revoked ? "Restaurar acceso" : "Revocar acceso"}
        </button>
      ) : (
        <form action={action} className="min-w-64 max-w-sm space-y-3 whitespace-normal">
          <input type="hidden" name="userId" value={operator.userId} />
          <p className="text-sm">
            {revoked
              ? <>¿Restaurar el acceso de <strong>{operator.name}</strong>?</>
              : <>¿Revocar el acceso de <strong>{operator.name}</strong>? Dejará de ver y operar en TrazFlow. Su historial se conserva.</>}
          </p>
          {!revoked && hasActiveDeliveryAssignments(operator) && (
            <p className="feedback feedback-warning text-sm">
              Tiene {operator.inTransitOrders} {operator.inTransitOrders === 1 ? "entrega" : "entregas"} en tránsito asignada{operator.inTransitOrders === 1 ? "" : "s"}.
              Reasigná las órdenes antes de revocar el acceso.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="button-primary button-sm" disabled={pending}>
              {pending ? "Guardando…" : revoked ? "Confirmar restauración" : "Confirmar revocación"}
            </button>
            <button type="button" className="button-secondary button-sm" disabled={pending} onClick={() => setConfirming(false)}>Cancelar</button>
          </div>
        </form>
      )}
      {state.error && <p role="alert" className="feedback feedback-danger max-w-sm whitespace-normal">{state.error}</p>}
    </div>
  );
}

