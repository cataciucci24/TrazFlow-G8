import type { ProductUnit } from "@/lib/pallets/units";
import type { OrderStatus } from "@/lib/types";

export type DeliveryDiscrepancyType = "missing" | "surplus" | "damaged" | "wrong_order";
export type DeliveryOutcome =
  | "content_required"
  | "delivered"
  | "already_processed"
  | "surplus_recorded"
  | "pallet_not_found"
  | "wrong_order"
  | "order_not_found"
  | "invalid_status"
  | "invalid_pallet_status"
  | "invalid_discrepancy_type"
  | "forbidden"
  | "invalid_input"
  | "error";

export type DeliveryPallet = {
  contents?: { productName: string; productSku: string; batchNumber: string; quantity: number | null; unitOfMeasure: ProductUnit }[];
  id: string;
  qrCode: string;
  productName: string;
  productSku: string;
  batchNumber: string;
  quantity: number | null;
  unitOfMeasure: ProductUnit;
  deliveryOutcome: "delivered" | "missing" | "damaged" | "content_mismatch" | null;
  processedAt: string | null;
};

export type DeliveryResult = {
  outcome: DeliveryOutcome;
  message: string;
  pallet: Pick<DeliveryPallet, "id" | "qrCode" | "productName" | "productSku" | "batchNumber"> | null;
};

export type AssignedDelivery = {
  id: string;
  /** Número de la orden para mostrar, el mismo que ven logística y depósito (ver `orderDisplayCode`). */
  code: string;
  recipientName: string;
  status: OrderStatus;
  estimatedDispatchDate: string;
  palletCount: number;
  processedCount: number;
};
