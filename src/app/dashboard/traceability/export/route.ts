import { canAccessDashboard } from "@/lib/auth/profile";
import { getUserProfile } from "@/lib/auth/session";
import { buildTimelineWorkbook } from "@/lib/traceability/export";
import { getLotTraceability, getPalletsTimeline, getPalletTraceability } from "@/lib/traceability/queries";
import { orderDisplayCode } from "@/lib/orders/display";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * TRZ-59: descarga en Excel la línea de tiempo de un pallet (?qr=) o de un lote (?lote=). Mismos permisos que
 * la pantalla: pallet para logística y depósito, lote solo para logística. Rediseño: también la de todos los pallets
 * de una orden (?orden=<id>), solo para logística, desde el menú de la fila en Órdenes.
 */
export async function GET(request: Request) {
  const profile = await getUserProfile();
  if (!profile) return new Response("No autenticado", { status: 401 });
  if (!canAccessDashboard(profile)) return new Response("Sin permisos", { status: 403 });

  const params = new URL(request.url).searchParams;
  const qrParam = params.get("qr");
  const qr = qrParam?.trim() ? qrParam : null;
  const lot = params.get("lote")?.trim();
  const order = params.get("orden")?.trim();
  if (order) return exportOrder(order, profile.role, profile.companyId);
  if ((!qr && !lot) || (qr ?? lot ?? "").length > 512) return new Response("Consulta inválida", { status: 400 });

  if (qr) {
    if (profile.role !== "logistics_manager" && profile.role !== "warehouse_operator") return new Response("Sin permisos", { status: 403 });
    const traceability = await getPalletTraceability(qr, profile.companyId);
    if (!traceability) return new Response("Pallet no encontrado", { status: 404 });
    const { pallet } = traceability;
    const entries = await getPalletsTimeline([pallet.id], profile.companyId);
    const file = await buildTimelineWorkbook(
      `Trazabilidad del pallet ${pallet.qrCode}`,
      [`Producto: ${pallet.productName} (${pallet.productSku})`, `Lote: ${pallet.batchNumber}`],
      entries,
    );
    return download(file, `trazabilidad-${pallet.qrCode}`);
  }

  if (profile.role !== "logistics_manager") return new Response("Sin permisos", { status: 403 });
  const lots = await getLotTraceability(lot!);
  if (lots.length === 0) return new Response("Lote no encontrado", { status: 404 });
  const palletIds = lots.flatMap((item) => item.pallets.map(({ pallet }) => pallet.id));
  const entries = await getPalletsTimeline(palletIds, profile.companyId);
  const file = await buildTimelineWorkbook(
    `Trazabilidad del lote ${lot}`,
    lots.map((item) => `Producto: ${item.productName} (${item.productSku}) · ${item.pallets.length} pallets`),
    entries,
  );
  return download(file, `trazabilidad-lote-${lot}`);
}

async function exportOrder(orderId: string, role: string, companyId: string) {
  if (role !== "logistics_manager") return new Response("Sin permisos", { status: 403 });
  if (!UUID.test(orderId)) return new Response("Consulta inválida", { status: 400 });
  const supabase = await createClient();
  const { data: order, error } = await supabase.from("dispatch_orders")
    .select("id, source_system, external_id, estimated_dispatch_date, distributors ( name ), order_pallets ( pallet_id )")
    .eq("company_id", companyId).eq("id", orderId).maybeSingle();
  if (error) return new Response("No se pudo leer la orden", { status: 500 });
  if (!order) return new Response("Orden no encontrada", { status: 404 });
  const palletIds = ((order.order_pallets ?? []) as { pallet_id: string }[]).map((row) => row.pallet_id);
  if (palletIds.length === 0) return new Response("La orden no tiene pallets asociados", { status: 404 });
  const distributor = Array.isArray(order.distributors) ? order.distributors[0] : order.distributors;
  const code = orderDisplayCode({ id: order.id, sourceSystem: order.source_system, externalId: order.external_id });
  const entries = await getPalletsTimeline(palletIds, companyId);
  const file = await buildTimelineWorkbook(
    `Trazabilidad de la orden ${code}`,
    [`Distribuidora: ${(distributor as { name?: string } | null)?.name ?? "—"}`, `Pallets: ${new Set(palletIds).size}`],
    entries,
  );
  return download(file, `trazabilidad-orden-${code}`);
}

function download(file: ArrayBuffer, name: string) {
  const safe = name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 120);
  return new Response(Buffer.from(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${safe}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
