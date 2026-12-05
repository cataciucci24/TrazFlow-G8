import { createClient } from "@/lib/supabase/server";
import type { AssignedDelivery, DeliveryPallet } from "@/lib/deliveries/types";
import type { DeliveryReceiptSummary } from "@/lib/deliveries/receipts";
import type { OrderStatus } from "@/lib/types";
import { isProductUnit } from "@/lib/pallets/units";
import { orderDisplayCode } from "@/lib/orders/display";
import { argentinaToday } from "@/lib/plans/payments";

const DELIVERY_COLUMNS = "id, status, estimated_dispatch_date, source_system, external_id, distributors ( name ), order_pallets ( delivery_outcome )";

type DeliveryRow = {
  id: string; status: string; estimated_dispatch_date: string; source_system: string | null; external_id: string | null;
  distributors: { name: string } | { name: string }[] | null;
  order_pallets: { delivery_outcome: string | null }[] | null;
};

function toAssignedDelivery(row: DeliveryRow): AssignedDelivery {
  const recipient = Array.isArray(row.distributors) ? row.distributors[0] : row.distributors;
  const pallets = row.order_pallets ?? [];
  return {
    id: row.id,
    code: orderDisplayCode({ id: row.id, sourceSystem: row.source_system, externalId: row.external_id }),
    recipientName: recipient?.name ?? "Destinatario sin nombre",
    status: row.status as OrderStatus,
    estimatedDispatchDate: row.estimated_dispatch_date,
    palletCount: pallets.length,
    processedCount: pallets.filter((item) => item.delivery_outcome !== null).length,
  };
}

export async function getAssignedDeliveries(driverId: string): Promise<AssignedDelivery[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("dispatch_orders")
    .select(DELIVERY_COLUMNS)
    .eq("driver_id", driverId)
    .eq("status", "confirmed")
    .order("estimated_dispatch_date", { ascending: true });
  if (error) throw new Error("No se pudieron consultar las entregas asignadas.", { cause: error });
  return ((data ?? []) as DeliveryRow[]).map(toAssignedDelivery);
}

/** Entregas que el chofer cerró hoy (hora argentina): para que no desaparezcan de su pantalla al terminar. */
export async function getDeliveredToday(driverId: string, today = argentinaToday()): Promise<AssignedDelivery[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("dispatch_orders")
    .select(DELIVERY_COLUMNS)
    .eq("driver_id", driverId)
    .in("status", ["delivered", "delivered_with_discrepancy"])
    .gte("delivered_at", `${today}T00:00:00-03:00`)
    .order("delivered_at", { ascending: false });
  if (error) throw new Error("No se pudieron consultar las entregas de hoy.", { cause: error });
  return ((data ?? []) as DeliveryRow[]).map(toAssignedDelivery);
}

type DeliveryPalletRow = {
  pallet_id: string; qr_code: string; product_name: string; product_sku: string;
  batch_number: string; quantity: number | null; unit_of_measure: string;
  delivery_outcome: DeliveryPallet["deliveryOutcome"]; processed_at: string | null;
};

export async function getOrderDeliveryPallets(orderId: string): Promise<DeliveryPallet[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_order_delivery_pallets", { p_order_id: orderId });
  if (error) throw new Error("No se pudieron consultar los pallets de la entrega.", { cause: error });
  const rows = ((data ?? []) as DeliveryPalletRow[]).map((row) => ({
    id: row.pallet_id,
    qrCode: row.qr_code,
    productName: row.product_name,
    productSku: row.product_sku,
    batchNumber: row.batch_number,
    quantity: row.quantity,
    unitOfMeasure: isProductUnit(row.unit_of_measure) ? row.unit_of_measure : "unidades",
    deliveryOutcome: row.delivery_outcome,
    processedAt: row.processed_at,
  }));
  const groups = new Map<string, DeliveryPallet>();
  for (const row of rows) {
    const item = { productName: row.productName, productSku: row.productSku, batchNumber: row.batchNumber, quantity: row.quantity, unitOfMeasure: row.unitOfMeasure };
    const existing = groups.get(row.id);
    if (existing) {
      existing.contents!.push(item);
      existing.productName = 'Pallet mixto (' + existing.contents!.length + ' ítems)';
      existing.quantity = null;
    } else groups.set(row.id, { ...row, contents: [item] });
  }
  return [...groups.values()];
}

/** Remitos firmados de una orden (TRZ-103). RLS: logística y depósito de la empresa, o el chofer asignado. */
export async function getOrderDeliveryReceipts(orderId: string): Promise<DeliveryReceiptSummary[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("order_delivery_receipts")
    .select("id, file_name, content_type, size_bytes, created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });
  if (error) throw new Error("No se pudieron consultar los remitos de la entrega.", { cause: error });
  return (data ?? []).map((row) => ({
    id: row.id,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
  }));
}
