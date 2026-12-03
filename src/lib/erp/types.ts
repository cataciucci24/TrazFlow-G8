/**
 * Contrato canónico TrazFlow ↔ ERP (US-ERP-02). Ver docs/erp-contract.md.
 *
 * Los DTOs no conocen a ningún ERP: identifican todo por `externalId` (id estable del ERP), nunca por nombre.
 * Este módulo no tiene secretos ni llamadas de red, así que se puede importar como tipo desde cualquier lado.
 */

/**
 * Versión del contrato. Cambia solo ante cambios incompatibles de los payloads. La 2 (TRZ-111, pallets mixtos) suma
 * ítems por pallet: ver docs/erp-contract-mixtos.md. Los eventos nuevos salen con esta versión.
 */
export const ERP_CONTRACT_VERSION = 2;

/** Versiones que aceptan validadores y adaptadores: los eventos v1 ya guardados en el outbox se procesan tal cual. */
export const ERP_CONTRACT_VERSIONS = [1, 2] as const;

export type ErpContractVersion = (typeof ERP_CONTRACT_VERSIONS)[number];

export function isSupportedContractVersion(value: unknown): value is ErpContractVersion {
  return ERP_CONTRACT_VERSIONS.some((version) => version === value);
}

export const ERP_PROVIDERS = ["mock", "erpnext", "odoo"] as const;

export type ErpProvider = (typeof ERP_PROVIDERS)[number];

export function isErpProvider(value: string): value is ErpProvider {
  return ERP_PROVIDERS.some((provider) => provider === value);
}

/* ---------- ERP → TrazFlow ---------- */

export type ErpProduct = {
  externalId: string;
  sku: string;
  name: string;
  /** Unidad de stock tal como la nombra el ERP. La traducción a products.unit_of_measure es de la sincronización. */
  uom: string;
  batchTracked: boolean;
  active: boolean;
  updatedAt: string;
};

export type ErpLot = {
  externalId: string;
  productExternalId: string;
  lotNumber: string;
  /** Fecha `YYYY-MM-DD` o null si el ERP no la informa. */
  manufacturingDate: string | null;
  expirationDate: string | null;
  active: boolean;
  updatedAt: string;
};

/**
 * Stock disponible por lote y depósito. El ERP no conoce pallets: el pallet físico (con su QR) lo crea TrazFlow
 * contra un lote del ERP.
 */
export type ErpStockBalance = {
  productExternalId: string;
  lotExternalId: string | null;
  warehouseExternalId: string;
  quantity: number;
  uom: string;
};

/**
 * Depósito del ERP (TRZ-101). `externalId` es el mismo valor que traen `ErpStockBalance.warehouseExternalId` y
 * `ErpDispatchOrderLine.warehouseExternalId` (en ERPNext, el `name` del Warehouse). Los grupos de depósitos no se
 * informan: no tienen stock.
 */
export type ErpWarehouse = {
  externalId: string;
  name: string;
  /** `false` = deshabilitado en el ERP. No se borra en TrazFlow: queda inactivo. */
  active: boolean;
  updatedAt: string;
};

export type ErpMasterData = {
  contractVersion: ErpContractVersion;
  fetchedAt: string;
  /**
   * Lista COMPLETA de depósitos, también con `updatedSince` (como el stock): un depósito que no viene se marca
   * inactivo en TrazFlow. Campo agregado al contrato v1 por TRZ-101.
   */
  warehouses: ErpWarehouse[];
  products: ErpProduct[];
  lots: ErpLot[];
  stock: ErpStockBalance[];
};

export type ErpDispatchOrderStatus = "pending" | "partially_delivered" | "delivered" | "cancelled";

export type ErpDispatchOrderLine = {
  externalId: string;
  productExternalId: string;
  quantity: number;
  uom: string;
  warehouseExternalId: string | null;
};

export type ErpDispatchOrder = {
  contractVersion: ErpContractVersion;
  externalId: string;
  status: ErpDispatchOrderStatus;
  /** Destinatario de la orden: dato de negocio, no un usuario de TrazFlow. */
  customer: { externalId: string; name: string };
  /** Fecha `YYYY-MM-DD` prevista de entrega. */
  scheduledDate: string | null;
  lines: ErpDispatchOrderLine[];
  updatedAt: string;
};

export type ErpPullOptions = {
  /** Solo registros modificados en el ERP desde este instante (ISO 8601). Sin valor, trae todo. */
  updatedSince?: string;
};

/* ---------- TrazFlow → ERP ---------- */

export type DispatchReportLine = {
  /** Línea de la orden del ERP que cubre este pallet, si se conoce. */
  orderLineExternalId: string | null;
  palletCode: string;
  productExternalId: string;
  lotExternalId: string;
  quantity: number;
  uom: string;
};

/** Despacho físico confirmado en TrazFlow: qué pallets y lotes salieron realmente. Un reporte por orden. */
export type DispatchReport = {
  contractVersion: ErpContractVersion;
  /** Igual en cada reintento del mismo despacho. Ver buildDispatchIdempotencyKey. */
  idempotencyKey: string;
  orderExternalId: string;
  dispatchedAt: string;
  operator: { id: string; name: string };
  lines: DispatchReportLine[];
};

export type DispatchReportResult = {
  /** Documento que generó el ERP (p. ej. el remito). */
  erpReference: string;
  /** true si el ERP ya tenía este idempotencyKey: el reporte se considera hecho y no se volvió a registrar. */
  duplicate: boolean;
  acceptedAt: string;
};

/**
 * Estado en el ERP del documento que generó un reporte de despacho (en ERPNext, el Delivery Note). Operación
 * agregada al contrato v1 por TRZ-100: es aditiva, los payloads existentes no cambian.
 *   - draft: el remito existe pero nadie lo confirmó; el stock del ERP todavía no bajó.
 *   - confirmed: confirmado; el ERP ya descontó el stock.
 *   - cancelled: anulado; el stock nunca salió del ERP.
 *   - not_found: no hay remito con esa clave (p. ej. se borró el borrador).
 */
export const DISPATCH_DOCUMENT_STATUSES = ["draft", "confirmed", "cancelled", "not_found"] as const;

export type DispatchDocumentState = (typeof DISPATCH_DOCUMENT_STATUSES)[number];

export type DispatchDocumentStatus = {
  status: DispatchDocumentState;
  /** Documento del ERP (p. ej. MAT-DN-2026-00001), o null si no se conoce. */
  erpReference: string | null;
};

export function isDispatchDocumentState(value: unknown): value is DispatchDocumentState {
  return DISPATCH_DOCUMENT_STATUSES.some((status) => status === value);
}

/* ---------- Entrega (TRZ-103) ---------- */
// Operaciones agregadas al contrato v1 por TRZ-103. Son aditivas: los reportes de despacho no cambian.

/** Resultado de un pallet esperado al cerrar la entrega (order_pallets.delivery_outcome). */
export const DELIVERY_PALLET_OUTCOMES = ["delivered", "missing", "damaged"] as const;
export type DeliveryPalletOutcome = (typeof DELIVERY_PALLET_OUTCOMES)[number];

/** Diferencias que registra el chofer (delivery_discrepancies.discrepancy_type). `content_mismatch` es solo v2. */
export const DELIVERY_DISCREPANCY_TYPES = ["missing", "surplus", "damaged", "wrong_order", "content_mismatch"] as const;
export type DeliveryDiscrepancyKind = (typeof DELIVERY_DISCREPANCY_TYPES)[number];

/** Lo que el chofer encontró en el pallet (v2). Sin id del ERP, va el texto tal cual se cargó: nunca se inventa un id. */
export type ObservedItem = {
  /** null si lo que se cargó no se pudo identificar en el ERP. */
  productExternalId: string | null;
  lotExternalId: string | null;
  observedSku: string | null;
  observedLot: string | null;
  /** > 0 cuando se conoce; null conserva una cantidad no informada. Cero conocido = detected: null. */
  quantity: number | null;
  /** null si no se pudo identificar la unidad, sin inferirla del ítem esperado. */
  uom: string | null;
};

/** Una diferencia de contenido (v2): `expected` null = sobrante, `detected` null = faltante. Nunca los dos null. */
export type ContentDifference = {
  expected: PalletItem | null;
  detected: ObservedItem | null;
};

export type DeliveryDiscrepancy = {
  palletCode: string | null;
  type: DeliveryDiscrepancyKind;
  /** Obligatorio y no vacío si type = content_mismatch; prohibido en los demás. */
  contentDifferences?: ContentDifference[];
};

/**
 * Entrega cerrada por el chofer: resultado por pallet y diferencias. Un reporte por orden, con la clave
 * `delivery:{orderExternalId}`. Va al mismo documento que generó el despacho (`dispatchIdempotencyKey`).
 */
export type DeliveryReport = {
  contractVersion: ErpContractVersion;
  idempotencyKey: string;
  orderExternalId: string;
  dispatchIdempotencyKey: string;
  deliveredAt: string;
  driver: { id: string; name: string | null };
  /** true si la entrega cerró con diferencias: el ERP la tiene que dejar marcada para revisión. */
  needsReview: boolean;
  lines: Array<{ palletCode: string; outcome: DeliveryPalletOutcome }>;
  discrepancies: DeliveryDiscrepancy[];
};

/**
 * Remito firmado que subió el chofer (foto o PDF). La clave es `delivery-receipt:{orderExternalId}:{id}`: uno por
 * archivo. El contenido viaja aparte (ver ErpClient.attachDeliveryReceipt), no en el outbox.
 */
export type DeliveryReceipt = {
  contractVersion: ErpContractVersion;
  idempotencyKey: string;
  orderExternalId: string;
  dispatchIdempotencyKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
};

export type DeliveryReportResult = {
  /** Documento del ERP donde quedó registrada la entrega (en ERPNext, el Delivery Note del despacho). */
  erpReference: string;
  /** true si el ERP ya tenía esta clave: no se volvió a registrar. */
  duplicate: boolean;
  acceptedAt: string;
};

/** Hasta 10 MB, igual que el bucket delivery-receipts. */
export const DELIVERY_RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
export const DELIVERY_RECEIPT_CONTENT_TYPES = [
  "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf",
] as const;

export function buildDeliveryIdempotencyKey(orderExternalId: string): string {
  const id = orderExternalId.trim();
  if (!id) throw new Error("orderExternalId vacío: no se puede armar la clave de idempotencia");
  return `delivery:${id}`;
}

/* ---------- Movimientos de stock (TRZ-62) y escaneos de despacho (TRZ-63) ---------- */

/** receipt = alta (Material Receipt), issue = baja (Material Issue). */
export const STOCK_ENTRY_TYPES = ["receipt", "issue"] as const;
export type StockEntryType = (typeof STOCK_ENTRY_TYPES)[number];

/** Alta o ajuste de stock que TrazFlow le pide al ERP. Queda en borrador: lo confirma el ERP. */
export type StockEntryReport = {
  contractVersion: ErpContractVersion;
  /** stock-entry:{id} */
  idempotencyKey: string;
  entryType: StockEntryType;
  productExternalId: string;
  lotExternalId: string;
  warehouseExternalId: string;
  quantity: number;
  uom: string;
  reason: string;
  requestedAt: string;
  requestedBy: { id: string; name: string | null };
};

/**
 * USH1: una fila de la planilla de stock. El ERP crea el producto y el lote si faltan y deja el stock en borrador,
 * como un Stock Entry. Se identifica por SKU y número de lote porque el producto puede no existir todavía.
 */
export type StockImportReport = {
  contractVersion: ErpContractVersion;
  /** stock-import:{importación}:{fila} */
  idempotencyKey: string;
  sku: string;
  productName: string;
  lotNumber: string;
  /** Fecha `YYYY-MM-DD`. */
  expirationDate: string;
  warehouseExternalId: string;
  quantity: number;
  uom: string;
  requestedAt: string;
  requestedBy: { id: string; name: string | null };
};

/** Snapshot de un ítem físico del pallet (v2). */
export type PalletItem = {
  productExternalId: string;
  lotExternalId: string;
  /** > 0 */
  quantity: number;
  uom: string;
};

/**
 * Un pallet escaneado en el despacho (scan) o que dejó de estarlo (unscan: se desasoció o se corrigió su cantidad).
 * scanIdempotencyKey es la clave del escaneo al que se refiere; en un scan es la misma idempotencyKey.
 * v1: un solo producto y lote, como está guardado en el outbox.
 */
export type PalletScanReportV1 = {
  contractVersion: 1;
  /** pallet-scan:{orden}:{pallet}:{n} o pallet-unscan:{orden}:{pallet}:{n} */
  idempotencyKey: string;
  action: "scan" | "unscan";
  scanIdempotencyKey: string;
  orderExternalId: string;
  palletCode: string;
  productExternalId: string;
  lotExternalId: string;
  quantity: number;
  uom: string;
  at: string;
};

/**
 * v2 (TRZ-111): todos los ítems del pallet. En un unscan, `items` es la copia exacta de los del scan original
 * (`scanIdempotencyKey`), aunque el pallet haya cambiado después.
 */
export type PalletScanReportV2 = {
  contractVersion: 2;
  idempotencyKey: string;
  action: "scan" | "unscan";
  scanIdempotencyKey: string;
  orderExternalId: string;
  palletCode: string;
  /** ≥ 1, sin producto + lote repetido. */
  items: PalletItem[];
  at: string;
};

export type PalletScanReport = PalletScanReportV1 | PalletScanReportV2;

/* ---------- Política de salida de lotes (TRZ-65) ---------- */

/** Cómo elige el ERP qué lote sale primero: el más viejo (fifo), el más nuevo (lifo) o el que vence antes (expiry). */
export const BATCH_PICKING_POLICIES = ["fifo", "lifo", "expiry"] as const;
export type BatchPickingPolicy = (typeof BATCH_PICKING_POLICIES)[number];

export function isBatchPickingPolicy(value: unknown): value is BatchPickingPolicy {
  return BATCH_PICKING_POLICIES.some((policy) => policy === value);
}

export type ErpHealth = {
  provider: ErpProvider;
  ok: true;
  latencyMs: number;
  checkedAt: string;
};

/**
 * Clave de idempotencia del reporte de despacho. Depende solo de la orden externa, así que confirmar dos veces o
 * reintentar el envío produce siempre la misma clave.
 */
export function buildDispatchIdempotencyKey(orderExternalId: string): string {
  const id = orderExternalId.trim();
  if (!id) throw new Error("orderExternalId vacío: no se puede armar la clave de idempotencia");
  return `dispatch:${id}`;
}

/* ---------- Errores ---------- */

export type ErpErrorCode =
  | "config" // falta o es inválida la configuración del proveedor
  | "unauthorized" // 401/403: credenciales inválidas o sin permisos
  | "validation" // 400/417/422: el ERP rechazó el dato; reintentar no lo arregla
  | "not_found" // 404: la entidad referida no existe en el ERP
  | "conflict" // 409: choque con un registro existente que no es el mismo reporte
  | "rate_limited" // 429
  | "timeout"
  | "network" // no hubo respuesta HTTP
  | "unavailable" // 5xx
  | "invalid_response" // respuesta que no respeta el contrato
  | "not_ready" // falta algo previo en el ERP (p. ej. la entrega llega antes que el remito del despacho)
  | "unsupported"; // el ERP conectado no soporta la operación (TRZ-121): no aplica, no se reintenta

const RETRYABLE_CODES: ReadonlySet<ErpErrorCode> = new Set(["rate_limited", "timeout", "network", "unavailable", "not_ready"]);

/**
 * Error tipado del ERP. `message` está sanitizado: nunca contiene credenciales, headers ni trazas del ERP, así que
 * se puede guardar (erp_outbox_events.last_error) y mostrar a logística.
 */
export class ErpError extends Error {
  readonly code: ErpErrorCode;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(code: ErpErrorCode, message: string, options: { status?: number | null; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "ErpError";
    this.code = code;
    this.retryable = RETRYABLE_CODES.has(code);
    this.status = options.status ?? null;
  }
}

export function isErpError(error: unknown): error is ErpError {
  return error instanceof ErpError;
}

/* ---------- Capacidades (TRZ-121) ---------- */

/**
 * Operaciones opcionales del contrato. El núcleo obligatorio de todo adaptador es `healthcheck` + `pullMasterData`;
 * lo demás lo declara cada uno en `ErpClient.capabilities`, y la app no llama a lo que no está soportado.
 */
export const ERP_OPTIONAL_OPERATIONS = [
  "dispatchOrders",
  "dispatchReport",
  "dispatchStatus",
  "deliveryReport",
  "deliveryAttachments",
  "palletScan",
  "stockEntry",
  "stockImport",
  "batchPickingPolicy",
] as const;

export type ErpOptionalOperation = (typeof ERP_OPTIONAL_OPERATIONS)[number];

export type ErpCapabilities = Readonly<Record<ErpOptionalOperation, boolean>>;

/** Para adaptadores que implementan el contrato completo (ERPNext, mock). */
export const FULL_ERP_CAPABILITIES: ErpCapabilities = Object.freeze({
  dispatchOrders: true,
  dispatchReport: true,
  dispatchStatus: true,
  deliveryReport: true,
  deliveryAttachments: true,
  palletScan: true,
  stockEntry: true,
  stockImport: true,
  batchPickingPolicy: true,
});

export const ERP_OPERATION_LABELS: Readonly<Record<ErpOptionalOperation, string>> = Object.freeze({
  dispatchOrders: "Órdenes de despacho",
  dispatchReport: "Informar despachos",
  dispatchStatus: "Estado de remitos",
  deliveryReport: "Informar entregas",
  deliveryAttachments: "Adjuntar remitos firmados",
  palletScan: "Documento de preparación (scan de pallets)",
  stockEntry: "Altas y bajas de stock",
  stockImport: "Importación de stock",
  batchPickingPolicy: "Regla de salida de lotes",
});

/** Error para una operación que el adaptador no soporta: `unsupported`, no reintentable. */
export function unsupportedOperation(provider: string, operation: ErpOptionalOperation): ErpError {
  return new ErpError(
    "unsupported",
    `El ERP conectado (${provider}) no soporta esta operación: ${ERP_OPERATION_LABELS[operation].toLowerCase()}. No aplica.`,
  );
}

/** Traduce un status HTTP al código del contrato. */
export function erpErrorCodeFromStatus(status: number): ErpErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  return "validation";
}
