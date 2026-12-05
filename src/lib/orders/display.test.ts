import { describe, expect, it } from "vitest";

import { formatOrderDate, orderDisplayCode, orderSteps } from "./display";

const ID = "3f9c2d1e-8b7a-4c6d-9e0f-1a2b3c4d5e6f";

describe("orderDisplayCode", () => {
  it("usa el número del ERP cuando la orden vino de ahí", () => {
    expect(orderDisplayCode({ id: ID, sourceSystem: "erp", externalId: "SAL-ORD-2026-00012" })).toBe("SAL-ORD-2026-00012");
  });

  it("marca los ids numéricos del ERP para que no parezcan una cantidad", () => {
    expect(orderDisplayCode({ id: ID, sourceSystem: "erp", externalId: "42" })).toBe("N.º 42");
  });

  it("sin ERP muestra un código corto del id interno", () => {
    expect(orderDisplayCode({ id: ID })).toBe("3F9C2D1E");
    expect(orderDisplayCode({ id: ID, sourceSystem: "erp", externalId: "  " })).toBe("3F9C2D1E");
    expect(orderDisplayCode({ id: ID, sourceSystem: "trazflow", externalId: "SAL-ORD-1" })).toBe("3F9C2D1E");
  });
});

describe("formatOrderDate", () => {
  it("pasa la fecha de la base a formato argentino sin correrla de día", () => {
    expect(formatOrderDate("2026-12-05")).toBe("05/12/2026");
    expect(formatOrderDate(null)).toBe("—");
  });
});

describe("orderSteps", () => {
  const states = (status: Parameters<typeof orderSteps>[0]) => orderSteps(status).map((step) => step.state);

  it("marca el paso actual y los anteriores como hechos", () => {
    expect(states("draft")).toEqual(["current", "upcoming", "upcoming", "upcoming"]);
    expect(states("validating")).toEqual(["done", "current", "upcoming", "upcoming"]);
    expect(states("confirmed")).toEqual(["done", "done", "current", "upcoming"]);
    expect(states("delivered")).toEqual(["done", "done", "done", "done"]);
  });

  it("una discrepancia queda como advertencia en su paso", () => {
    expect(states("has_discrepancy")).toEqual(["done", "warning", "upcoming", "upcoming"]);
    expect(orderSteps("has_discrepancy")[1].label).toBe("Con discrepancia");
    expect(states("delivered_with_discrepancy")).toEqual(["done", "done", "done", "warning"]);
    expect(orderSteps("delivered_with_discrepancy")[3].label).toBe("Entregada con diferencia");
  });
});
