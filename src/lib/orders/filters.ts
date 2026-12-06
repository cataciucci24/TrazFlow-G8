import { ORDER_STATUS_LABELS } from "./labels";
import type { OrderStatus } from "../types";

/** Origen de la orden en la URL: `erp` o `manual` (en la base, `source_system` = 'erp' | 'trazflow'). */
export type OrderOrigin = "" | "erp" | "manual";

export type OrderFilters = {
  status: OrderStatus | "";
  distributor: string;
  /** Texto libre: código de la orden, código del ERP, distribuidora u observaciones. */
  q: string;
  /** Rango de fecha de despacho, `YYYY-MM-DD`. */
  from: string;
  to: string;
  origin: OrderOrigin;
};
export type OrderSearchParams = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SEARCH = 100;

function single(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function isoDate(value: string): string {
  if (!ISO_DATE.test(value)) return "";
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : "";
}

/** Los valores repetidos o desconocidos no se convierten en filtros de base de datos. */
export function readOrderFilters(params: OrderSearchParams): OrderFilters {
  const rawStatus = single(params.status);
  const status = rawStatus && Object.hasOwn(ORDER_STATUS_LABELS, rawStatus) ? rawStatus as OrderStatus : "";
  const rawDistributor = single(params.distributor);
  const distributor = UUID.test(rawDistributor) ? rawDistributor.toLowerCase() : "";
  const q = single(params.q).trim().replace(/\s+/g, " ").slice(0, MAX_SEARCH);
  let from = isoDate(single(params.from));
  let to = isoDate(single(params.to));
  // Un rango invertido se lee como el rango correcto, no como "ninguna orden".
  if (from && to && from > to) [from, to] = [to, from];
  const rawOrigin = single(params.origin);
  const origin: OrderOrigin = rawOrigin === "erp" || rawOrigin === "manual" ? rawOrigin : "";
  return { status, distributor, q, from, to, origin };
}

/** Filtros del panel plegable ("Filtros · N"); la búsqueda queda a la vista y no cuenta. El rango de fechas cuenta como uno. */
export function countPanelFilters(filters: OrderFilters): number {
  return [filters.status, filters.distributor, filters.origin].filter(Boolean).length + (filters.from || filters.to ? 1 : 0);
}

export function hasOrderFilters(filters: OrderFilters): boolean {
  return Boolean(filters.q) || countPanelFilters(filters) > 0;
}

type FilterableQuery<T> = {
  eq: (column: string, value: string) => T;
  gte: (column: string, value: string) => T;
  lte: (column: string, value: string) => T;
};

/** Filtros que resuelve la base. La búsqueda de texto se aplica después, con `matchesOrderSearch`. */
export function applyOrderFilters<T extends FilterableQuery<T>>(query: T, filters: OrderFilters): T {
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.distributor) query = query.eq("distributor_id", filters.distributor);
  if (filters.from) query = query.gte("estimated_dispatch_date", filters.from);
  if (filters.to) query = query.lte("estimated_dispatch_date", filters.to);
  if (filters.origin) query = query.eq("source_system", filters.origin === "erp" ? "erp" : "trazflow");
  return query;
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Búsqueda sin distinguir mayúsculas ni tildes sobre lo que se ve en la fila: el código que se muestra (número del
 * ERP o comienzo del id), el código externo, la distribuidora y las observaciones.
 */
export function matchesOrderSearch(
  order: { displayCode: string; externalId?: string | null; distributorName?: string | null; notes?: string | null },
  q: string,
): boolean {
  const needle = normalize(q.trim());
  if (!needle) return true;
  return [order.displayCode, order.externalId, order.distributorName, order.notes]
    .some((value) => value ? normalize(value).includes(needle) : false);
}
