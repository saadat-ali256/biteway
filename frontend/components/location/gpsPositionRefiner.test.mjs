import assert from "node:assert/strict";
import test from "node:test";
import {
  formatGpsAccuracyWarning,
  getRecommendedZoomForAccuracy,
  normalizeGpsAccuracy,
  shouldAcceptGpsReading
} from "./gpsPositionRefiner.ts";

test("accepts initial GPS reading and tighter subsequent readings, rejecting coarser drift", () => {
  const firstCoarse = { latitude: 31.48677, longitude: 74.33748, accuracy: 3910 };
  assert.equal(shouldAcceptGpsReading(null, firstCoarse), true);

  const tighterWifi = { latitude: 31.5112, longitude: 74.3441, accuracy: 45 };
  assert.equal(shouldAcceptGpsReading(firstCoarse, tighterWifi), true);

  const coarserFallback = { latitude: 31.49, longitude: 74.34, accuracy: 1200 };
  assert.equal(shouldAcceptGpsReading(tighterWifi, coarserFallback), false);

  const identicalAccuracy = { latitude: 31.51125, longitude: 74.34415, accuracy: 45 };
  assert.equal(shouldAcceptGpsReading(tighterWifi, identicalAccuracy), false);
});

test("chooses zoomed-out context for coarse IP locations and street zoom for precise GPS", () => {
  assert.equal(getRecommendedZoomForAccuracy(3910), 13);
  assert.equal(getRecommendedZoomForAccuracy(1200), 14);
  assert.equal(getRecommendedZoomForAccuracy(400), 15);
  assert.equal(getRecommendedZoomForAccuracy(80), 16);
  assert.equal(getRecommendedZoomForAccuracy(20), 17);
});

test("normalizes accuracy values and formats clear warnings only above 500m", () => {
  assert.equal(normalizeGpsAccuracy(3910.4), 3910);
  assert.equal(normalizeGpsAccuracy(NaN), null);
  assert.equal(formatGpsAccuracyWarning(45), "");
  assert.match(formatGpsAccuracyWarning(800), /Moderate GPS accuracy/);
  assert.match(formatGpsAccuracyWarning(3910), /Approximate network\/IP location/);
});
