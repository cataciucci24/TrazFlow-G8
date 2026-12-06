"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { Modal } from "@/components/ui/modal";
import { MixedPalletForm } from "@/components/pallets/mixed-pallet-form";
import type { ErpStockRow } from "@/lib/erp-stock/types";
import type { Lot } from "@/lib/types";
import type { Warehouse } from "@/lib/warehouses/types";

/**
 * "Nuevo pallet" sin salir de la orden: abre el mismo formulario de "Armar pallet" en un diálogo. Al armarlo, la
 * página se actualiza y el pallet aparece entre los disponibles para asociar.
 */
export function NewPalletButton({ lots, warehouses, erpLots, label = "Nuevo pallet", variant = "primary" }: {
  lots: Lot[];
  warehouses: Warehouse[];
  erpLots?: ErpStockRow[];
  label?: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={`button-${variant}`} onClick={() => setOpen(true)}>
      <Plus aria-hidden="true" />{label}
    </button>
    <Modal open={open} onClose={() => setOpen(false)} title="Nuevo pallet"
      description="Uno o varios productos y lotes, identificados con un solo QR. Al armarlo aparece en la lista para asociarlo.">
      <MixedPalletForm lots={lots} warehouses={warehouses} erpLots={erpLots} embedded />
    </Modal>
  </>;
}
