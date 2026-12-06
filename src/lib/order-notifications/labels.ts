import type { OrderNotificationEventType } from "@/lib/order-notifications/types";

/** Etiquetas legibles para los tipos de notificación conocidos. */
export const ORDER_NOTIFICATION_LABELS: Record<OrderNotificationEventType, string> = {
  dispatch_wrong_pallet: "Pallet incorrecto",
  dispatch_missing_pallets: "Pallets sin validar",
  reception_wrong_pallet: "Pallet incorrecto en recepción",
  reception_reported_discrepancy: "Discrepancia en recepción",
};

export type OrderNotificationKind = "dispatch" | "reception" | "other";

/** Despacho (lo que pasó al validar en depósito), recepción (lo que reportó el chofer o la distribuidora) u otro. */
export function notificationKind(eventType: string): OrderNotificationKind {
  if (eventType.startsWith("dispatch_")) return "dispatch";
  if (eventType.startsWith("reception_")) return "reception";
  return "other";
}
