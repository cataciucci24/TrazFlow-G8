import { describe, expect, it } from "vitest";

import { deliveryClosingSummary, deliveryFeedback, feedbackVibration, hasItemDifference } from "./feedback";
import type { DeliveryResult } from "./types";

const result = (outcome: DeliveryResult["outcome"], message = "mensaje"): DeliveryResult => ({ outcome, message, pallet: null });

describe("hasItemDifference", () => {
  const expected = [
    { productSku: "ACE-500", batchNumber: "L-1", quantity: 20 },
    { productSku: "ARR-1KG", batchNumber: "L-2", quantity: 10 },
  ];

  it("no marca diferencia si el chofer confirma lo esperado", () => {
    expect(hasItemDifference(expected, expected.map((item) => ({ ...item })))).toBe(false);
    expect(hasItemDifference(expected, undefined)).toBe(false);
  });

  it("detecta otra cantidad o un ítem que falta", () => {
    expect(hasItemDifference(expected, [{ ...expected[0], quantity: 18 }, expected[1]])).toBe(true);
    expect(hasItemDifference(expected, [expected[0]])).toBe(true);
    expect(hasItemDifference(expected, [expected[0], { ...expected[1], batchNumber: "L-9" }])).toBe(true);
  });
});

describe("deliveryFeedback", () => {
  it("distingue un pallet entregado bien de uno con incidencia", () => {
    expect(deliveryFeedback(result("delivered"), false)).toMatchObject({ tone: "success", title: "Pallet entregado" });
    expect(deliveryFeedback(result("delivered"), true)).toMatchObject({ tone: "warning", title: "Incidencia registrada" });
  });

  it("las diferencias registradas son advertencias y los errores muestran el mensaje de la base", () => {
    expect(deliveryFeedback(result("wrong_order"), false).tone).toBe("warning");
    expect(deliveryFeedback(result("surplus_recorded"), false).tone).toBe("warning");
    expect(deliveryFeedback(result("invalid_status", "La entrega ya fue cerrada."), false))
      .toEqual({ tone: "danger", title: "No se pudo registrar", detail: "La entrega ya fue cerrada." });
  });

  it("vibra corto si salió bien y doble si no", () => {
    expect(feedbackVibration("success")).toBe(60);
    expect(feedbackVibration("warning")).toEqual([120, 80, 120]);
  });
});

describe("deliveryClosingSummary", () => {
  it("cuenta los entregados y las incidencias", () => {
    expect(deliveryClosingSummary([{ deliveryOutcome: "delivered" }, { deliveryOutcome: "damaged" }]))
      .toBe("Entrega cerrada: 1 pallet entregado y 1 con incidencia.");
    expect(deliveryClosingSummary([{ deliveryOutcome: "delivered" }, { deliveryOutcome: "delivered" }]))
      .toBe("Entrega cerrada: 2 pallets entregados.");
    expect(deliveryClosingSummary([])).toBe("Entrega cerrada.");
  });
});
