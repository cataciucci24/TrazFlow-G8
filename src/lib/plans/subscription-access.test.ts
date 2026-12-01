import { expect, test } from "vitest";
import { subscriptionAccessResult } from "./subscription-access";

test("distingue suscripción vigente, terminada, ausencia y errores", () => {
  expect(subscriptionAccessResult([{ canceled_at: null, access_until: null, ended: false }], null)).toMatchObject({ available: true, ended: false });
  expect(subscriptionAccessResult([{ canceled_at: "2026-01-01", access_until: "2026-02-01", ended: true }], null)).toMatchObject({ available: true, ended: true });
  expect(subscriptionAccessResult([], null)).toMatchObject({ available: true, reason: "unassigned" });
  expect(subscriptionAccessResult(null, null)).toMatchObject({ available: false, reason: "missing" });
  expect(subscriptionAccessResult([{ canceled_at: null, access_until: null, ended: true }], null)).toMatchObject({ available: false, reason: "missing" });
  expect(subscriptionAccessResult(null, { code: "42501" })).toMatchObject({ available: false, reason: "unauthorized" });
  expect(subscriptionAccessResult(null, { code: "offline" })).toMatchObject({ available: false, reason: "unavailable" });
});
