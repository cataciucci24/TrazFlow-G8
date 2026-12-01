import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { PAYMENT_SELECT, toPayment, type CompanyPayment, type PaymentRow, type SubscriptionAccess } from "./payments.ts";
import { subscriptionAccessResult } from "./subscription-access";

/** RLS restringe la lectura a logística activa de la propia empresa. */
export const getCompanyPayments = cache(async (companyId: string): Promise<{ available: boolean; payments: CompanyPayment[] }> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.from("company_payments").select(PAYMENT_SELECT)
      .eq("company_id", companyId).order("payment_date", { ascending: false }).order("created_at", { ascending: false });
    if (error) return { available: false, payments: [] };
    return { available: true, payments: ((data ?? []) as PaymentRow[]).map(toPayment) };
  } catch {
    return { available: false, payments: [] };
  }
});

export async function getCompanyPayment(companyId: string, paymentId: string): Promise<CompanyPayment | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("company_payments").select(PAYMENT_SELECT)
    .eq("company_id", companyId).eq("id", paymentId).maybeSingle();
  if (error) throw new Error(`No se pudo leer el pago (${error.code}).`, { cause: error });
  return data ? toPayment(data as PaymentRow) : null;
}

/** La respuesta vacía representa una empresa sin plan; los errores quedan diferenciados. */
export const getSubscriptionAccess = cache(async (): Promise<SubscriptionAccess> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_company_subscription_access");
    return subscriptionAccessResult(data, error);
  } catch {
    return subscriptionAccessResult(null, { code: "unavailable" });
  }
});
