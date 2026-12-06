import type { ReactNode } from "react";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { PALLET_STATUS_LABELS } from "@/lib/pallets/labels";
import { ORDER_STATUS_LABELS } from "@/lib/orders/labels";
import type { OrderStatus, PalletStatus } from "@/lib/types";

export type AlertStatus = "critical" | "caution" | "upcoming";
export type AlertType = "expiration" | "stock";
export type CompactSummaryTone = "neutral" | "brand" | "sky" | "violet" | "amber" | "green" | "red";

type PageHeaderProps = {
  title: string;
  description?: string;
  eyebrow?: string;
  action?: ReactNode;
  /** Estado de la entidad (una pill), debajo de la descripción. Las acciones se alinean arriba, con el título. */
  status?: ReactNode;
};

export function PageHeader({ title, description, eyebrow, action, status }: PageHeaderProps) {
  return (
    <header className={`page-header ${status ? "page-header-with-status" : ""}`}>
      <div className="min-w-0">
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
        {status ? <div className="page-header-status">{status}</div> : null}
      </div>
      {action ? <div className="page-header-actions">{action}</div> : null}
    </header>
  );
}

type SectionHeaderProps = {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  id?: string;
};

export function SectionHeader({ title, description, action, id }: SectionHeaderProps) {
  return (
    <div className="section-header">
      <div className="min-w-0">
        <h2 id={id} className="section-title">{title}</h2>
        {description ? <p className="section-description">{description}</p> : null}
      </div>
      {action ? <div className="section-header-actions">{action}</div> : null}
    </div>
  );
}

/** Panel del rediseño: cabecera con título, cuerpo y pie opcional sobre fondo hundido. */
export function Panel({ title, description, aside, footer, children, flush = false, className = "", labelledBy }: {
  title?: string;
  description?: ReactNode;
  aside?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  /** Sin padding en el cuerpo (listas que llegan al borde). */
  flush?: boolean;
  className?: string;
  /** id para el título, si la sección lo usa como nombre accesible. */
  labelledBy?: string;
}) {
  return (
    <section className={`panel ${className}`} aria-labelledby={title && labelledBy ? labelledBy : undefined}>
      {title ? (
        <div className="panel-head">
          <div className="min-w-0">
            <h2 id={labelledBy} className="panel-title">{title}</h2>
            {description ? <p className="meta mt-0.5">{description}</p> : null}
          </div>
          {aside ? <div className="panel-aside">{aside}</div> : null}
        </div>
      ) : null}
      {children ? <div className={flush ? "panel-body-flush" : "panel-body"}>{children}</div> : null}
      {footer ? <div className="panel-foot">{footer}</div> : null}
    </section>
  );
}

/** Pares etiqueta/valor en grilla que se acomoda sola al ancho. */
export function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="facts">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Pestañas que son links (`?tab=`): la pestaña abierta queda en la URL, se puede compartir y no se pierde cuando la
 * página se actualiza sola. Es navegación entre secciones, no un tablist con paneles ocultos.
 */
export function TabNav({ label, items }: {
  label: string;
  items: { href: string; label: string; count?: number; active: boolean }[];
}) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((item) => (
        <Link key={item.href} href={item.href} scroll={false} className="tab" aria-current={item.active ? "page" : undefined}>
          {item.label}
          {typeof item.count === "number" ? <span className="tab-count">{item.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

export function Surface({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`surface ${className}`}>{children}</div>;
}

/** Shared operational card for the warehouse and driver home screens. */
export function OperationCard({ code, title, status, children }: {
  code: string;
  title: string;
  status: ReactNode;
  children?: ReactNode;
}) {
  return <>
    <div className="operation-card-heading">
      <div className="min-w-0">
        <p className="code text-sm font-semibold">{code}</p>
        <p className="mt-1 break-words text-sm text-[var(--ink-2)]">{title}</p>
      </div>
      {status}
    </div>
    {children}
  </>;
}

/** Anillo de avance (rediseño): completados sobre el total, con el número en el centro. */
export function ProgressRing({ completed, total, label, size = 46 }: { completed: number; total: number; label: string; size?: number }) {
  const ratio = total ? Math.min(1, completed / total) : 0;
  const radius = 15.5;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className="progress-ring" style={{ width: size, height: size }} role="img" aria-label={`${completed} de ${total} ${label}`}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r={radius} className="progress-ring-track" />
        <circle cx="18" cy="18" r={radius} className={`progress-ring-fill ${ratio === 1 ? "progress-ring-done" : ""}`}
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} />
      </svg>
      <span className="progress-ring-text" aria-hidden="true">{completed}<small>/{total}</small></span>
    </span>
  );
}

/** Same progress semantics and appearance for dispatch validation and delivery. */
export function OperationProgress({ completed, total, label }: { completed: number; total: number; label: string }) {
  return <div className="operation-progress">
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={completed}
      aria-valuetext={`${completed} de ${total} ${label}`} className="operation-progress-track">
      <div className="operation-progress-fill" style={{ width: `${total ? Math.min(100, (completed / total) * 100) : 0}%` }} />
    </div>
    <p className="mt-2 text-sm text-[var(--ink-3)]">{completed} de {total} {label}</p>
  </div>;
}

export function TableShell({ children, label, mobileLayout = "table", className = "" }: {
  children: ReactNode;
  label: string;
  mobileLayout?: "table" | "rows";
  className?: string;
}) {
  return (
    <div className="table-container">
      {mobileLayout === "table" ? <p className="table-scroll-hint">Deslizá horizontalmente para ver todas las columnas.</p> : null}
      <div className={`table-shell ${mobileLayout === "rows" ? "table-shell-rows" : ""} ${className}`} role="region" aria-label={label} tabIndex={0}>
        {children}
      </div>
    </div>
  );
}

const alertStatusDetails: Record<AlertStatus, { label: string; className: string }> = {
  critical: { label: "Crítico", className: "status-critical" },
  caution: { label: "Precaución", className: "status-caution" },
  upcoming: { label: "Próximo", className: "status-upcoming" },
};

export function StatusBadge({ status }: { status: AlertStatus }) {
  const detail = alertStatusDetails[status];
  return <span className={`status-badge ${detail.className}`}>{detail.label}</span>;
}

export function AlertTypeBadge({ type }: { type: AlertType }) {
  return (
    <span className={`type-badge ${type === "expiration" ? "type-expiration" : "type-stock"}`}>
      {type === "expiration" ? "VENCIMIENTO" : "STOCK"}
    </span>
  );
}

export type BadgeTone = "neutral" | "info" | "assigned" | "warning" | "success" | "danger";

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`status-badge badge-${tone}`}>{children}</span>;
}

export function FilterPanel({ label, children, onClear }: { label: string; children: ReactNode; onClear?: () => void }) {
  return (
    <section aria-label={label} className="filter-panel">
      <div className="filter-grid">{children}</div>
      {onClear ? <button type="button" onClick={onClear} className="button-ghost mt-3">Limpiar filtros</button> : null}
    </section>
  );
}

const palletStatusClasses: Record<PalletStatus, BadgeTone> = {
  in_warehouse: "info",
  assigned: "assigned",
  in_transit: "warning",
  delivered: "success",
  delivery_discrepancy: "danger",
};

export function PalletStatusBadge({ status }: { status: PalletStatus }) {
  return <Badge tone={palletStatusClasses[status]}>{PALLET_STATUS_LABELS[status]}</Badge>;
}

const orderStatusClasses: Record<OrderStatus, BadgeTone> = {
  draft: "neutral",
  validating: "info",
  has_discrepancy: "danger",
  confirmed: "warning",
  delivered: "success",
  delivered_with_discrepancy: "danger",
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={orderStatusClasses[status]}>{ORDER_STATUS_LABELS[status]}</Badge>;
}

export function SummaryCard({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: number | string;
  detail?: string;
  tone?: AlertStatus;
}) {
  return (
    <div className={`summary-card ${tone ? `summary-${tone}` : ""}`}>
      <p className="summary-label">{label}</p>
      <p className="summary-value">{value}</p>
      {detail ? <p className="summary-detail">{detail}</p> : null}
    </div>
  );
}

export function CompactSummaryCard({
  label,
  value,
  tone = "neutral",
  onClick,
  pressed,
}: {
  label: string;
  value: number | string;
  tone?: CompactSummaryTone;
  /** Con onClick la tarjeta se vuelve un botón de filtro; `pressed` marca el filtro activo. */
  onClick?: () => void;
  pressed?: boolean;
}) {
  const content = (
    <>
      <span className="compact-summary-label">{label}</span>
      <span className="compact-summary-value">{value}</span>
    </>
  );
  if (!onClick) return <div className={`compact-summary-card compact-tone-${tone}`}>{content}</div>;
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed ?? false} className={`compact-summary-card compact-tone-${tone} compact-summary-button`}>
      {content}
    </button>
  );
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <Inbox aria-hidden="true" />
      <h3>{title}</h3>
      <p>{description}</p>
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-3">{action}</div> : null}
    </div>
  );
}

export function InlineAlert({ variant = "info", children, className = "", id, announce = true }: {
  variant?: "danger" | "success" | "warning" | "info";
  children: ReactNode;
  className?: string;
  id?: string;
  announce?: boolean;
}) {
  return <div id={id} role={announce ? variant === "danger" ? "alert" : "status" : undefined} aria-atomic="true" className={`feedback feedback-${variant} ${className}`}>{children}</div>;
}

export function LoadingState({ label = "Cargando…", skeleton = false }: { label?: string; skeleton?: boolean }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" aria-atomic="true" className={skeleton ? "space-y-6" : "flex items-center gap-3 text-sm text-[var(--muted)]"}>
      <span>{label}</span>
      {skeleton ? (
        <div aria-hidden="true" className="space-y-6 animate-pulse motion-reduce:animate-none">
          <div className="space-y-3"><div className="h-8 w-2/3 max-w-sm rounded-lg bg-[var(--sunken-strong)]" /><div className="h-4 w-5/6 max-w-lg rounded-lg bg-[var(--sunken-strong)]" /></div>
          <div className="surface space-y-4 p-5">{[0, 1, 2].map((row) => <div key={row} className="space-y-2"><div className="h-5 w-1/2 rounded bg-[var(--sunken-strong)]" /><div className="h-4 w-full rounded bg-[var(--sunken)]" /></div>)}</div>
        </div>
      ) : <span aria-hidden="true" className="size-4 shrink-0 animate-spin rounded-full border-2 border-[var(--brand-border)] border-t-[var(--brand)] motion-reduce:animate-none" />}
    </div>
  );
}
