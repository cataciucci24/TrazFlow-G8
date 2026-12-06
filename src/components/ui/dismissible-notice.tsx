"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { InlineAlert } from "@/components/ui/design-system";

/**
 * Aviso informativo que se puede cerrar con una X (rediseño). Queda cerrado mientras la pantalla esté abierta, también
 * cuando la página se actualiza sola; vuelve a aparecer al entrar de nuevo. Para errores que hay que resolver no se
 * usa: esos quedan a la vista.
 */
export function DismissibleNotice({ variant = "info", children, label = "Cerrar aviso", announce = false }: {
  variant?: "info" | "warning" | "success";
  children: ReactNode;
  /** Nombre accesible de la X. */
  label?: string;
  /** Anunciarlo a lectores de pantalla al aparecer (resultado de una acción). */
  announce?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <InlineAlert variant={variant} announce={announce} className="notice-dismissible">
      <div className="min-w-0 flex-1">{children}</div>
      <button type="button" className="notice-dismiss" aria-label={label} onClick={() => setDismissed(true)}>
        <X aria-hidden="true" />
      </button>
    </InlineAlert>
  );
}
