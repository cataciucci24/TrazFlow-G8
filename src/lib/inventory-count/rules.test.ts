import { describe, expect, it } from "vitest";
import type { Pallet } from "@/lib/types";
import { classifyCountScan } from "./rules";
const pallet = (id: string, currentLocationId = "loc") => ({ id, currentLocationId } as Pallet);
describe("comparación del conteo", () => {
  it("distingue coincidencia, duplicado y pallet no esperado", () => {
    const a = pallet("a"), b = pallet("b");
    expect(classifyCountScan(a, [a], [])).toBe("matched");
    expect(classifyCountScan(a, [a], [a])).toBe("duplicate");
    expect(classifyCountScan(b, [a], [])).toBe("different");
  });
  it("detecta un cambio de ubicación incluso si el pallet estaba en la foto inicial", () => {
    expect(classifyCountScan(pallet("a", "otra"), [pallet("a")], [], "loc")).toBe("different");
  });
});
