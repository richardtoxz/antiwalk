import assert from "node:assert/strict";
import test from "node:test";
import { journeyVehicles, movedInView, stagePoints } from "../lib/navigation/journey-map.ts";
import type { LngLat } from "../lib/geo/route-geometry.ts";
import type { JourneyLeg, JourneyOption } from "../lib/transport/journeys.ts";

// A street from west to east: 0.01 degree is about 1 km.
const LAT = -15.8;
const LINE: LngLat[] = [[-48.1, LAT], [-47.8, LAT]];
const at = (lng: number) => ({ name: String(lng), lat: LAT, lng });
const leg = (mode: JourneyLeg["mode"], from: number, to: number, extra = {}) =>
  ({ mode, from: at(from), to: at(to), path: [[from, LAT], [to, LAT]], ...extra }) as unknown as JourneyLeg;

const walk = leg("walk", -48.005, -48);
const first = leg("bus", -48, -47.95, { line: "0.092", tripId: 7 });
const second = leg("bus", -47.95, -47.9, { line: "2302", tripId: 9 });
const option = { id: "a", legs: [walk, first, second] } as JourneyOption;
const bus = (vehicleId: string, lineShortName: string, tripId: number, lng: number) => ({ vehicleId, lineShortName, tripId, lat: LAT, lng });
const ids = (vehicles: { vehicleId: string }[]) => vehicles.map(({ vehicleId }) => vehicleId);
const lineOf = () => LINE;

test("the map only shows the buses the passenger takes", () => {
  const vehicles = [bus("own", "0.092", 7, -48.02), bus("other", "0.092", 8, -48.01), bus("later", "2302", 9, -48), bus("else", "2302", 10, -47.96)];
  assert.deepEqual(ids(journeyVehicles(option, null, vehicles, lineOf)), ["own", "later"]);
  assert.deepEqual(ids(journeyVehicles(option, { leg: second, step: "board" }, vehicles, lineOf)), ["later"]);
  assert.deepEqual(ids(journeyVehicles(option, { leg: first, step: "board", vehicleId: "other" }, vehicles, lineOf)), ["other", "later"]);
});

test("without knowing the bus, it shows the next ones to reach the stop", () => {
  const vehicles = [bus("far", "0.092", 1, -48.09), bus("near", "0.092", 2, -48.01), bus("mid", "0.092", 3, -48.04), bus("gone", "0.092", 4, -47.98), bus("later", "2302", 5, -47.96)];
  assert.deepEqual(ids(journeyVehicles(option, { leg: walk, step: "go" }, vehicles, lineOf)), ["near", "mid"]);
  assert.deepEqual(journeyVehicles(option, { leg: first, step: "alight" }, vehicles, lineOf), []);
  assert.deepEqual(journeyVehicles(option, null, vehicles, () => []), []);
});

test("the map brings together what the passenger does now", () => {
  const own: LngLat = [-48.006, LAT];
  const coming: LngLat = [-48.02, LAT];
  assert.deepEqual(stagePoints({ leg: walk, step: "go" }, own, null), [[-48, LAT], own]);
  assert.deepEqual(stagePoints({ leg: first, step: "board" }, own, coming), [[-48, LAT], own, coming]);
  assert.deepEqual(stagePoints({ leg: first, step: "board" }, null, [-48.09, LAT]), [[-48, LAT]], "a bus too far away stays out");
  assert.deepEqual(stagePoints({ leg: first, step: "alight" }, null, coming), [[-47.95, LAT], coming]);
  // Planned from home for a trip somewhere else.
  assert.deepEqual(stagePoints({ leg: walk, step: "go" }, [-47.5, LAT], null).length, 4);
});

test("small readings of the GPS do not move the map", () => {
  const stop: LngLat = [-48, LAT];
  assert.equal(movedInView([stop, [-48.005, LAT]], [stop, [-48.0051, LAT]]), false);
  assert.equal(movedInView([stop, [-48.005, LAT]], [stop, [-48.004, LAT]]), true);
  assert.equal(movedInView([stop], [stop, [-48.005, LAT]]), true, "the bus showed up");
});
