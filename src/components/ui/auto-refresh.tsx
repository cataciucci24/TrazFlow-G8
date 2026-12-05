"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Vuelve a pedir los datos de la página cada `seconds` segundos, para que lo que hace otro rol aparezca solo
 * (logística ve avanzar la entrega, el chofer ve llegar la orden cuando depósito confirma el despacho).
 *
 * `router.refresh()` solo actualiza lo que viene del servidor: lo que el usuario está escribiendo o el modal abierto
 * no se pierden. Igual se saltea la vuelta si la pestaña está oculta, hay un diálogo abierto o el foco está en un
 * campo, o la cámara está encendida, para no mover la pantalla mientras alguien está operando.
 */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      // Diálogo abierto o cámara del escáner encendida: refrescar reiniciaría la cámara a mitad de un escaneo.
      if (document.querySelector("dialog[open], video")) return;
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) return;
      router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
