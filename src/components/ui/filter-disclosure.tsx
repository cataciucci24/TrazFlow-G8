"use client";

import { useId, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";

/**
 * Botón "Filtros · N" que pliega un panel de filtros dentro de una barra de listado (rediseño). Devuelve el botón y el
 * panel como hermanos para que la barra los ubique en su grilla. Los campos ocultos se siguen enviando con el
 * formulario, así que los filtros aplicados no se pierden al plegar.
 */
export function FilterDisclosure({ activeCount, defaultOpen = false, children }: {
  /** Filtros aplicados que viven en el panel. */
  activeCount: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return <>
    <button type="button" className="list-toolbar-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
      <SlidersHorizontal aria-hidden="true" />
      Filtros{activeCount > 0 ? ` · ${activeCount}` : ""}
    </button>
    <div id={panelId} className="list-toolbar-panel" hidden={!open}>{children}</div>
  </>;
}
