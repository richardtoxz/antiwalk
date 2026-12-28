import test from "node:test";
import assert from "node:assert/strict";
import {
  filterAccessibleArrivals,
  getWheelchairBadgeInfo,
  hasKnownAccessibilityInfo,
  normalizeWheelchairAccessible,
} from "../lib/transport/accessibility.ts";
import { projectVehiclesOntoStops } from "../lib/transport/stop-board.ts";
import { vehiclePopup } from "../lib/map/features.ts";

test("normalizeWheelchairAccessible treats only explicit booleans as known", () => {
  assert.equal(normalizeWheelchairAccessible(true), true);
  assert.equal(normalizeWheelchairAccessible(false), false);
  assert.equal(normalizeWheelchairAccessible(null), null);
  assert.equal(normalizeWheelchairAccessible(undefined), null);
  assert.equal(normalizeWheelchairAccessible("true"), null);
  assert.equal(normalizeWheelchairAccessible(1), null);
  assert.equal(normalizeWheelchairAccessible(0), null);
});

test("getWheelchairBadgeInfo distinguishes true, false, and unknown (null)", () => {
  assert.deepEqual(getWheelchairBadgeInfo(true), {
    accessible: true,
    label: "Acessível",
    ariaLabel: "Veículo acessível para cadeirantes",
  });
  assert.deepEqual(getWheelchairBadgeInfo(false), {
    accessible: false,
    label: "Sem acessibilidade",
    ariaLabel: "Veículo sem acessibilidade",
  });
  assert.equal(getWheelchairBadgeInfo(null), null);
  assert.equal(getWheelchairBadgeInfo(undefined), null);
});

test("hasKnownAccessibilityInfo and filterAccessibleArrivals behave correctly", () => {
  assert.equal(hasKnownAccessibilityInfo([]), false);
  assert.equal(
    hasKnownAccessibilityInfo([{ wheelchairAccessible: null }, {}]),
    false,
  );
  assert.equal(
    hasKnownAccessibilityInfo([
      { wheelchairAccessible: null },
      { wheelchairAccessible: false },
    ]),
    true,
  );
  assert.equal(
    hasKnownAccessibilityInfo([
      { wheelchairAccessible: null },
      { wheelchairAccessible: true },
    ]),
    true,
  );

  const items = [
    { id: "a", wheelchairAccessible: true },
    { id: "b", wheelchairAccessible: false },
    { id: "c", wheelchairAccessible: null },
    { id: "d" },
  ];
  assert.deepEqual(
    filterAccessibleArrivals(items, false).map((item) => item.id),
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(
    filterAccessibleArrivals(items, true).map((item) => item.id),
    ["a"],
  );
});

test("projectVehiclesOntoStops preserves wheelchairAccessible on projected vehicles", () => {
  const now = Date.parse("2026-12-28T10:00:00.000Z");
  const freshAt = new Date(now - 10_000).toISOString();
  const routeLine: [number, number][] = [
    [-47.88, -15.75],
    [-47.88, -15.85],
  ];
  const stops = [
    { stopId: 1, name: "Início", lat: -15.755, lng: -47.88 },
    { stopId: 2, name: "Fim", lat: -15.815, lng: -47.88 },
  ];
  const projected = projectVehiclesOntoStops(
    [
      { vehicleId: "V1", lat: -15.76, lng: -47.88, observedAt: freshAt, wheelchairAccessible: true },
      { vehicleId: "V2", lat: -15.78, lng: -47.88, observedAt: freshAt, wheelchairAccessible: false },
      { vehicleId: "V3", lat: -15.80, lng: -47.88, observedAt: freshAt, wheelchairAccessible: null },
    ],
    stops,
    routeLine,
    now,
  );

  assert.equal(projected.length, 3);
  assert.equal(projected[0].wheelchairAccessible, true);
  assert.equal(projected[1].wheelchairAccessible, false);
  assert.equal(projected[2].wheelchairAccessible, null);
});

test("vehiclePopup renders accessibility only when wheelchairAccessible is explicitly true or false", () => {
  const now = Date.parse("2026-12-28T10:00:00.000Z");
  const base = {
    vehicleId: "235661",
    lat: -15.79,
    lng: -47.88,
    observedAt: new Date(now - 5_000).toISOString(),
    lineShortName: "0.224",
  };

  const accessibleHtml = vehiclePopup({ ...base, wheelchairAccessible: true }, now);
  assert.ok(accessibleHtml.includes("Acessível"));
  assert.ok(accessibleHtml.includes("Veículo acessível para cadeirantes"));
  assert.ok(accessibleHtml.includes("<svg"));

  const notAccessibleHtml = vehiclePopup({ ...base, wheelchairAccessible: false }, now);
  assert.ok(notAccessibleHtml.includes("Sem acessibilidade"));
  assert.ok(!notAccessibleHtml.includes("Veículo acessível para cadeirantes"));

  const unknownHtml = vehiclePopup({ ...base, wheelchairAccessible: null }, now);
  assert.ok(!unknownHtml.includes("Acessível"));
  assert.ok(!unknownHtml.includes("Sem acessibilidade"));
});
