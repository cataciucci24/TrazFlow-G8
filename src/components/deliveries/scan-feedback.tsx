import type { DeliveryFeedback, FeedbackTone } from "@/lib/deliveries/feedback";

const STYLES: Record<FeedbackTone, { box: string; icon: string }> = {
  success: { box: "border-[var(--success-line)] bg-[var(--success-soft)] text-[var(--success)]", icon: "bg-[var(--success)]" },
  warning: { box: "border-[var(--caution-line)] bg-[var(--caution-soft)] text-[var(--caution)]", icon: "bg-[var(--caution)]" },
  danger: { box: "border-[var(--critical-line)] bg-[var(--critical-soft)] text-[var(--critical)]", icon: "bg-[var(--critical)]" },
};

/** Resultado de un escaneo en grande: se lee de lejos (en el depósito, o proyectado en una demo). */
export function ScanFeedback({ feedback }: { feedback: DeliveryFeedback }) {
  const style = STYLES[feedback.tone];
  return (
    <div role={feedback.tone === "danger" ? "alert" : "status"} className={`flex items-center gap-4 rounded-2xl border p-4 sm:p-5 ${style.box}`}>
      <span aria-hidden="true" className={`grid size-12 shrink-0 place-items-center rounded-full text-white sm:size-14 ${style.icon}`}>
        <svg viewBox="0 0 24 24" className="size-7 fill-none stroke-current" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          {feedback.tone === "success" ? <path d="m5 12 4.5 4.5L19 7" />
            : feedback.tone === "warning" ? <path d="M12 6v7M12 17.5v.01" />
            : <path d="M7 7l10 10M17 7 7 17" />}
        </svg>
      </span>
      <div className="min-w-0">
        <p className="text-lg font-bold leading-6 sm:text-xl">{feedback.title}</p>
        <p className="mt-1 text-sm">{feedback.detail}</p>
      </div>
    </div>
  );
}
