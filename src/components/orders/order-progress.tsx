import { orderSteps, type OrderStepState } from "@/lib/orders/display";
import type { OrderStatus } from "@/lib/types";

const DOT: Record<OrderStepState, string> = {
  done: "border-emerald-600 bg-emerald-600 text-white",
  current: "border-[var(--brand)] bg-[var(--brand)] text-white ring-4 ring-[var(--brand-soft)]",
  warning: "border-amber-500 bg-amber-500 text-white ring-4 ring-amber-100",
  upcoming: "border-stone-300 bg-white text-stone-400",
};

const LABEL: Record<OrderStepState, string> = {
  done: "text-stone-700",
  current: "font-bold text-stone-950",
  warning: "font-bold text-amber-800",
  upcoming: "text-stone-400",
};

const STATE_TEXT: Record<OrderStepState, string> = {
  done: "completado",
  current: "paso actual",
  warning: "paso actual, con diferencias",
  upcoming: "pendiente",
};

/** Recorrido de la orden de punta a punta: dónde está ahora y qué falta (Pendiente → … → Entregada). */
export function OrderProgress({ status }: { status: OrderStatus }) {
  const steps = orderSteps(status);
  return (
    <ol className="surface grid grid-cols-4 gap-1 p-4 sm:p-5" aria-label="Recorrido de la orden">
      {steps.map((step, index) => (
        <li key={step.id} className="relative flex flex-col items-center gap-2 text-center"
          aria-current={step.state === "current" || step.state === "warning" ? "step" : undefined}>
          {index > 0 && (
            <span aria-hidden="true"
              className={`absolute top-4 right-1/2 h-0.5 w-full -translate-y-1/2 ${step.state === "upcoming" ? "bg-stone-200" : "bg-emerald-600"}`} />
          )}
          <span className={`relative grid size-8 place-items-center rounded-full border-2 text-sm font-bold ${DOT[step.state]}`}>
            {step.state === "done" ? (
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-none stroke-current" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4.5 4.5L19 7" /></svg>
            ) : step.state === "warning" ? "!" : index + 1}
          </span>
          <span className={`text-xs leading-4 sm:text-sm ${LABEL[step.state]}`}>
            {step.label}<span className="sr-only">: {STATE_TEXT[step.state]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
