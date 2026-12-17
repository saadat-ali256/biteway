import assert from "node:assert/strict";
import test from "node:test";
import { clearCustomerDestination, isNewerRiderLocation } from "./riderLocationUpdate.ts";

test("accepts a newer rider location", () => {
  assert.equal(isNewerRiderLocation("2026-12-04T10:00:00.000Z", "2026-12-04T10:00:10.000Z"), true);
});

test("ignores duplicate and out-of-order rider locations", () => {
  const current = "2026-12-04T10:00:10.000Z";
  assert.equal(isNewerRiderLocation(current, current), false);
  assert.equal(isNewerRiderLocation(current, "2026-12-04T10:00:00.000Z"), false);
});

test("ignores malformed incoming timestamps", () => {
  assert.equal(isNewerRiderLocation(null, "invalid"), false);
});

test("clears destination coordinates only for the matching order", () => {
  const activeDelivery = {
    orderId: "order-1",
    destinationLocation: { latitude: 40.7, longitude: -74 }
  };
  assert.deepEqual(clearCustomerDestination(activeDelivery, "order-1"), {
    ...activeDelivery,
    destinationLocation: null
  });
  assert.equal(clearCustomerDestination(activeDelivery, "order-2"), activeDelivery);
  assert.equal(clearCustomerDestination(null, "order-1"), null);
});
