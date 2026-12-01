import type { SubscriptionAccess } from "./payments";

type AccessRow = { canceled_at: string | null; access_until: string | null; ended: boolean };
type AccessError = { code?: string; status?: number } | null;
export function subscriptionAccessResult(data: AccessRow[] | null, error: AccessError): SubscriptionAccess {
  if (error) return { available: false, canceledAt: null, accessUntil: null, ended: false,
    reason: error.code === "42501" || error.code === "PGRST301" || error.status === 401 || error.status === 403 ? "unauthorized" : "unavailable" };
  if (Array.isArray(data) && data.length === 0) return { available: true, canceledAt: null, accessUntil: null, ended: false, reason: "unassigned" };
  const row = data?.[0];
  if (!row || typeof row.ended !== "boolean" || (row.ended && !row.access_until)) return { available: false, canceledAt: null, accessUntil: null, ended: false, reason: "missing" };
  return { available: true, canceledAt: row.canceled_at, accessUntil: row.access_until, ended: row.ended };
}
