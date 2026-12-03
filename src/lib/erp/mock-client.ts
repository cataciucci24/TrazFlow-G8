import "server-only";

import type { ErpClient } from "./client.ts";
import { MOCK_ERP_FIXTURES, type MockErpFixtures } from "./fixtures.ts";
import type { MockDispatchStatus, MockScenario } from "./mock-scenarios.ts";
import {
  ERP_CONTRACT_VERSION,
  ErpError,
  FULL_ERP_CAPABILITIES,
  type BatchPickingPolicy,
  type DeliveryReceipt,
  type DeliveryReport,
  type DeliveryReportResult,
  type DispatchDocumentStatus,
  type DispatchReport,
  type DispatchReportResult,
  type ErpDispatchOrder,
  type ErpHealth,
  type ErpMasterData,
  type ErpPullOptions,
  type PalletItem,
  type PalletScanReport,
  type StockEntryReport,
  type StockImportReport,
} from "./types.ts";
import {
  assertValidDeliveryReceipt,
  assertValidDeliveryReport,
  assertValidDispatchReport,
  assertValidErpWarehouses,
  assertValidIdempotencyKey,
  assertValidPalletScanReport,
  assertValidStockEntryReport,
  assertValidStockImportReport,
  palletScanItems,
} from "./validation.ts";

export type MockErpClientOptions = {
  /** Falla permanente de todas las llamadas. `validation` solo afecta a las que escriben (reportes y remitos). */
  scenario?: MockScenario;
  /** Fallas de una sola vez, consumidas en orden por las próximas llamadas (para probar reintentos). */
  failures?: MockScenario[];
  fixtures?: MockErpFixtures;
  now?: () => Date;
  /** Qué responde getDispatchStatus (ERP_MOCK_DISPATCH_STATUS). Por defecto `confirmed`. */
  dispatchStatus?: MockDispatchStatus;
  /** Qué responde getBatchPickingPolicy (TRZ-65). Por defecto `expiry`. */
  batchPickingPolicy?: BatchPickingPolicy;
};

type Operation =
  | "healthcheck"
  | "pullMasterData"
  | "pullDispatchOrders"
  | "reportDispatch"
  | "getDispatchStatus"
  | "reportDelivery"
  | "attachDeliveryReceipt"
  | "getBatchPickingPolicy"
  | "reportStockEntry"
  | "reportStockImport"
  | "reportPalletScan";

const WRITE_OPERATIONS: ReadonlySet<Operation> = new Set([
  "reportDispatch", "reportDelivery", "attachDeliveryReceipt", "reportStockEntry", "reportStockImport", "reportPalletScan",
]);

type StoredReport = { fingerprint: string; result: DispatchReportResult };

/**
 * ERP en memoria con fixtures deterministas. Simula respuestas válidas, timeout (sin respuesta), 401, 422, 500 y
 * duplicados por idempotencyKey. Reportar un despacho marca la orden como entregada en la memoria del mock, pero
 * NO descuenta stock: el saldo del mock es siempre el de los fixtures.
 */
export class MockErpClient implements ErpClient {
  readonly provider = "mock" as const;
  readonly capabilities = FULL_ERP_CAPABILITIES;

  readonly #scenario: MockScenario;
  readonly #failures: MockScenario[];
  readonly #data: MockErpFixtures;
  readonly #now: () => Date;
  readonly #reports = new Map<string, StoredReport>();
  /** Entregas y remitos informados (TRZ-103), por clave. */
  readonly #deliveries = new Map<string, StoredReport>();
  /** Pick List simulado (TRZ-63/TRZ-111): filas por clave de scan, y las claves de unscan ya aplicadas. */
  readonly #pickRows = new Map<string, PalletItem[]>();
  readonly #scanned = new Set<string>();
  readonly #unscanned = new Set<string>();
  readonly #dispatchStatus: MockDispatchStatus;
  readonly #batchPickingPolicy: BatchPickingPolicy;

  constructor(options: MockErpClientOptions = {}) {
    this.#scenario = options.scenario ?? "ok";
    this.#failures = [...(options.failures ?? [])];
    this.#data = structuredClone(options.fixtures ?? MOCK_ERP_FIXTURES);
    this.#now = options.now ?? (() => new Date());
    this.#dispatchStatus = options.dispatchStatus ?? "confirmed";
    this.#batchPickingPolicy = options.batchPickingPolicy ?? "expiry";
  }

  async healthcheck(): Promise<ErpHealth> {
    this.#simulate("healthcheck");
    return { provider: this.provider, ok: true, latencyMs: 0, checkedAt: this.#now().toISOString() };
  }

  async pullMasterData(options: ErpPullOptions = {}): Promise<ErpMasterData> {
    this.#simulate("pullMasterData");
    const changed = updatedSinceFilter(options);
    // Depósitos y stock van siempre completos: el que no viene se marca inactivo / en 0.
    assertValidErpWarehouses(this.#data.warehouses);
    return structuredClone({
      contractVersion: ERP_CONTRACT_VERSION,
      fetchedAt: this.#now().toISOString(),
      warehouses: this.#data.warehouses,
      products: this.#data.products.filter(changed),
      lots: this.#data.lots.filter(changed),
      stock: this.#data.stock,
    });
  }

  async pullDispatchOrders(options: ErpPullOptions = {}): Promise<ErpDispatchOrder[]> {
    this.#simulate("pullDispatchOrders");
    const changed = updatedSinceFilter(options);
    return structuredClone(
      this.#data.orders.filter((order) => isOpen(order) && changed(order)),
    );
  }

  async reportDispatch(report: DispatchReport): Promise<DispatchReportResult> {
    this.#simulate("reportDispatch");
    assertValidDispatchReport(report);

    // Como el remito real: las filas se comparan sin importar el orden (TRZ-111).
    const fingerprint = stableStringify({ ...report, lines: report.lines.map(stableStringify).sort() });
    const previous = this.#reports.get(report.idempotencyKey);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        throw new ErpError("conflict", `La clave ${report.idempotencyKey} ya se usó con otro contenido.`, { status: 409 });
      }
      return { ...previous.result, duplicate: true };
    }

    const order = this.#data.orders.find((candidate) => candidate.externalId === report.orderExternalId);
    if (!order) throw validation(`La orden ${report.orderExternalId} no existe en el ERP.`);
    if (!isOpen(order)) throw validation(`La orden ${order.externalId} está ${order.status}: no admite despachos.`);

    for (const line of report.lines) {
      if (!this.#data.products.some((product) => product.externalId === line.productExternalId)) {
        throw validation(`El producto ${line.productExternalId} no existe en el ERP.`);
      }
      const lot = this.#data.lots.find((candidate) => candidate.externalId === line.lotExternalId);
      if (!lot || lot.productExternalId !== line.productExternalId) {
        throw validation(`El lote ${line.lotExternalId} no corresponde al producto ${line.productExternalId}.`);
      }
      if (line.orderLineExternalId && !order.lines.some((orderLine) => orderLine.externalId === line.orderLineExternalId)) {
        throw validation(`La línea ${line.orderLineExternalId} no pertenece a la orden ${order.externalId}.`);
      }
    }

    const acceptedAt = this.#now().toISOString();
    const result: DispatchReportResult = {
      erpReference: `MOCK-DN-${String(this.#reports.size + 1).padStart(4, "0")}`,
      duplicate: false,
      acceptedAt,
    };
    this.#reports.set(report.idempotencyKey, { fingerprint, result });
    order.status = "delivered";
    order.updatedAt = acceptedAt;
    return { ...result };
  }

  /**
   * Simula que administración confirma el remito enseguida (`confirmed`), salvo con ERP_MOCK_DISPATCH_STATUS=draft.
   * Si la clave no está en memoria (el proceso se reinició, o es otra instancia en Vercel) responde igual, con
   * erpReference null: el mock no guarda estado confiable entre procesos y no queremos pallets trabados en local.
   */
  async getDispatchStatus(idempotencyKey: string): Promise<DispatchDocumentStatus> {
    this.#simulate("getDispatchStatus");
    assertValidIdempotencyKey(idempotencyKey);
    const stored = this.#reports.get(idempotencyKey);
    return { status: this.#dispatchStatus, erpReference: stored?.result.erpReference ?? null };
  }

  /**
   * Registra la entrega en memoria. Igual que el adaptador real, exige el despacho previo;
   * si el outbox entrega los eventos fuera de orden devuelve not_ready para reintentar.
   */
  async reportDelivery(report: DeliveryReport): Promise<DeliveryReportResult> {
    this.#simulate("reportDelivery");
    assertValidDeliveryReport(report);
    return this.#storeDelivery(report.idempotencyKey, report.dispatchIdempotencyKey, stableStringify(report));
  }

  async attachDeliveryReceipt(receipt: DeliveryReceipt, content: Uint8Array): Promise<DeliveryReportResult> {
    this.#simulate("attachDeliveryReceipt");
    assertValidDeliveryReceipt(receipt, content);
    const fingerprint = `${stableStringify(receipt)}:${content.byteLength}`;
    return this.#storeDelivery(receipt.idempotencyKey, receipt.dispatchIdempotencyKey, fingerprint);
  }

  async getBatchPickingPolicy(): Promise<BatchPickingPolicy> {
    this.#simulate("getBatchPickingPolicy");
    return this.#batchPickingPolicy;
  }

  /** TRZ-62: guarda el movimiento como borrador MOCK-STE-…, idempotente por clave. */
  async reportStockEntry(entry: StockEntryReport): Promise<DeliveryReportResult> {
    this.#simulate("reportStockEntry");
    assertValidStockEntryReport(entry);
    return this.#storeWrite(entry.idempotencyKey, `MOCK-STE-${entry.idempotencyKey.slice("stock-entry:".length)}`, stableStringify(entry));
  }

  async reportStockImport(entry: StockImportReport): Promise<DeliveryReportResult> {
    this.#simulate("reportStockImport");
    assertValidStockImportReport(entry);
    return this.#storeWrite(entry.idempotencyKey, `MOCK-STE-${entry.idempotencyKey.slice("stock-import:".length)}`, stableStringify(entry));
  }

  /**
   * TRZ-63 / TRZ-111: como el Pick List real, con filas por ítem marcadas con la clave del scan. El scan agrega todas
   * sus filas juntas (duplicado si ya hay alguna con esa clave); el unscan saca todas las filas de su scan, o
   * not_ready si el scan todavía no llegó, o duplicado si ya las sacó.
   */
  async reportPalletScan(scan: PalletScanReport): Promise<DeliveryReportResult> {
    this.#simulate("reportPalletScan");
    assertValidPalletScanReport(scan);
    const erpReference = `MOCK-PICK-${scan.orderExternalId}`;
    const result = (duplicate: boolean): DeliveryReportResult => ({ erpReference, duplicate, acceptedAt: this.#now().toISOString() });
    if (scan.action === "scan") {
      if (this.#scanned.has(scan.scanIdempotencyKey)) return result(true);
      this.#pickRows.set(scan.scanIdempotencyKey, structuredClone(palletScanItems(scan)));
      this.#scanned.add(scan.scanIdempotencyKey);
      return result(false);
    }
    if (this.#unscanned.has(scan.idempotencyKey)) return result(true);
    if (!this.#pickRows.has(scan.scanIdempotencyKey)) {
      throw new ErpError("not_ready", `Todavía no llegó el escaneo ${scan.scanIdempotencyKey}: se reintenta.`);
    }
    this.#pickRows.delete(scan.scanIdempotencyKey);
    this.#unscanned.add(scan.idempotencyKey);
    return result(false);
  }

  /** Filas del Pick List simulado por clave de scan (para tests). */
  pickListRows(scanIdempotencyKey: string): PalletItem[] | undefined {
    return structuredClone(this.#pickRows.get(scanIdempotencyKey));
  }

  #storeWrite(key: string, erpReference: string, fingerprint: string): DeliveryReportResult {
    const previous = this.#deliveries.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        throw new ErpError("conflict", `La clave ${key} ya se usó con otro contenido.`, { status: 409 });
      }
      return { ...previous.result, duplicate: true };
    }
    const result: DeliveryReportResult = { erpReference, duplicate: false, acceptedAt: this.#now().toISOString() };
    this.#deliveries.set(key, { fingerprint, result });
    return { ...result };
  }

  #storeDelivery(key: string, dispatchKey: string, fingerprint: string): DeliveryReportResult {
    const previous = this.#deliveries.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        throw new ErpError("conflict", `La clave ${key} ya se usó con otro contenido.`, { status: 409 });
      }
      return { ...previous.result, duplicate: true };
    }
    const dispatch = this.#reports.get(dispatchKey);
    if (!dispatch) throw new ErpError("not_ready", `Todavía no llegó el despacho ${dispatchKey}: se reintenta.`);
    const result: DeliveryReportResult = {
      erpReference: dispatch.result.erpReference,
      duplicate: false,
      acceptedAt: this.#now().toISOString(),
    };
    this.#deliveries.set(key, { fingerprint, result });
    return { ...result };
  }

  #simulate(operation: Operation): void {
    const scenario = this.#failures.shift() ?? this.#scenario;
    if (scenario === "validation" && !WRITE_OPERATIONS.has(operation)) return;
    switch (scenario) {
      case "ok":
        return;
      case "timeout":
        throw new ErpError("timeout", "El ERP no respondió a tiempo (mock).");
      case "unauthorized":
        throw new ErpError("unauthorized", "Credenciales del ERP inválidas (mock).", { status: 401 });
      case "validation":
        throw validation("El ERP rechazó el reporte (mock).");
      case "server_error":
        throw new ErpError("unavailable", "Error interno del ERP (mock).", { status: 500 });
    }
  }
}

function validation(message: string): ErpError {
  return new ErpError("validation", message, { status: 422 });
}

/** JSON con claves ordenadas: un payload que pasó por jsonb (erp_outbox_events) vuelve con otro orden de claves. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function isOpen(order: ErpDispatchOrder): boolean {
  return order.status === "pending" || order.status === "partially_delivered";
}

function updatedSinceFilter({ updatedSince }: ErpPullOptions): (record: { updatedAt: string }) => boolean {
  if (!updatedSince) return () => true;
  const since = Date.parse(updatedSince);
  if (Number.isNaN(since)) throw new ErpError("validation", "updatedSince no es una fecha ISO 8601.");
  return (record) => Date.parse(record.updatedAt) >= since;
}
