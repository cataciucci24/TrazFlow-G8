import assert from "node:assert/strict";
import { test } from "vitest";
import { resubmissionsLeft, resubmitDestination } from "./resubmission";

test("cada rechazo consume una de las tres solicitudes", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(resubmissionsLeft), [3, 2, 1, 0, 0]);
});

test("traduce los códigos de la RPC", () => {
  for (const code of [undefined, "P7401", "P7402", "P7403"]) assert.equal(resubmitDestination(code), "status");
  assert.equal(resubmitDestination("P7404"), "invalid-selection");
  assert.equal(resubmitDestination(""), "resubmit-failed");
  assert.equal(resubmitDestination("42501"), "resubmit-failed");
});
