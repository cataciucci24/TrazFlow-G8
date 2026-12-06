import { Panel } from "@/components/ui/design-system";
import type { OrderNotification } from "@/lib/order-notifications/types";
import { notificationKind, ORDER_NOTIFICATION_LABELS } from "@/lib/order-notifications/labels";

const DATE_FORMATTER = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Argentina/Buenos_Aires",
});

function NotificationList({ items, empty }: { items: OrderNotification[]; empty: string }) {
  if (items.length === 0) return <p className="order-note-empty">{empty}</p>;
  return (
    <ul className="order-note-list">
      {items.map((item) => (
        <li key={item.id} className="order-note-item">
          <span className="order-note-main">
            <span className="order-note-title">
              {ORDER_NOTIFICATION_LABELS[item.eventType as keyof typeof ORDER_NOTIFICATION_LABELS] ?? item.eventType}
            </span>
            <span className="order-note-description">{item.description}</span>
          </span>
          <time dateTime={item.createdAt} className="order-note-by">{DATE_FORMATTER.format(new Date(item.createdAt))}</time>
        </li>
      ))}
    </ul>
  );
}

/**
 * Notificaciones de la orden en dos columnas (rediseño): despacho y recepción. Los eventos de otro tipo, si los hay,
 * van abajo para no perderlos. Mismos datos que OrderNotificationsPanel (visibles por rol vía RLS).
 */
export function OrderNotificationsColumns({ notifications }: { notifications: OrderNotification[] }) {
  const dispatch = notifications.filter((item) => notificationKind(item.eventType) === "dispatch");
  const reception = notifications.filter((item) => notificationKind(item.eventType) === "reception");
  const other = notifications.filter((item) => notificationKind(item.eventType) === "other");
  return (
    <div className="section-stack">
      <div className="order-notes-grid">
        <Panel title="Despacho" description="Lo que pasó al validar en el depósito." flush>
          <NotificationList items={dispatch} empty="Sin notificaciones de despacho" />
        </Panel>
        <Panel title="Recepción" description="Lo que reportó el chofer o la distribuidora." flush>
          <NotificationList items={reception} empty="Sin notificaciones de recepción" />
        </Panel>
      </div>
      {other.length > 0 ? (
        <Panel title="Otros eventos" flush>
          <NotificationList items={other} empty="" />
        </Panel>
      ) : null}
    </div>
  );
}
