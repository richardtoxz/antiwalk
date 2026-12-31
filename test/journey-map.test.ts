import assert from "node:assert/strict";
import test from "node:test";
import { journeyVehicles, movedInView, needsFraming, stagePoints, tripOfLeg, type Framing } from "../lib/navigation/journey-map.ts";
import type { LngLat } from "../lib/geo/route-geometry.ts";
import type { JourneyLeg, JourneyOption } from "../lib/transport/journeys.ts";

// A street from west to east: 0.01 degree is about 1 km.
const LAT = -15.8;
const LINE: LngLat[] = [[-48.1, LAT], [-47.8, LAT]];
const at = (lng: number) => ({ name: String(lng), stopId: Math.round(-lng * 1000), lat: LAT, lng });
const leg = (mode: JourneyLeg["mode"], from: number, to: number, extra = {}) =>
  ({ mode, from: at(from), to: at(to), path: [[from, LAT], [to, LAT]], ...extra }) as unknown as JourneyLeg;

const walk = leg("walk", -48.005, -48);
const first = leg("bus", -48, -47.95, { line: "0.092", tripId: 7 });
const second = leg("bus", -47.95, -47.9, { line: "2302", tripId: 9 });
const option = { id: "a", legs: [walk, first, second] } as JourneyOption;
const bus = (vehicleId: string, lineShortName: string, tripId: number, lng: number) => ({ vehicleId, lineShortName, tripId, lat: LAT, lng });
const ids = (vehicles: { vehicleId: string }[]) => vehicles.map(({ vehicleId }) => vehicleId);
const tripOf = () => ({ stops: [-48.1, -48, -47.95, -47.9, -47.8].map(at), line: LINE });

test("the map only shows the bus to take next, and never one that went by the stop", () => {
  const vehicles = [bus("own", "0.092", 7, -48.02), bus("other", "0.092", 8, -48.01), bus("later", "2302", 9, -47.97)];
  assert.deepEqual(ids(journeyVehicles(option, null, vehicles, tripOf)), ["own"]);
  assert.deepEqual(ids(journeyVehicles(option, { leg: second, step: "board" }, vehicles, tripOf)), ["later"]);
  // The GPS says which one it is, also on the walk to it and on board.
  assert.deepEqual(ids(journeyVehicles(option, { leg: walk, step: "go", vehicleId: "other" }, vehicles, tripOf)), ["other"]);
  assert.deepEqual(ids(journeyVehicles(option, { leg: first, step: "alight", vehicleId: "own" }, vehicles, tripOf)), ["own"]);
  // The only bus of the trip went by: it is an earlier run, or one already lost.
  const gone = [bus("own", "0.092", 7, -47.98), bus("other", "0.092", 8, -48.01)];
  assert.deepEqual(ids(journeyVehicles(option, null, gone, tripOf)), ["other"]);
  assert.deepEqual(journeyVehicles(option, { leg: first, step: "alight" }, gone, tripOf), []);
});

test("without knowing the bus, it shows the next ones to reach the stop", () => {
  const vehicles = [bus("far", "0.092", 1, -48.09), bus("near", "0.092", 2, -48.01), bus("mid", "0.092", 3, -48.04), bus("gone", "0.092", 4, -47.98), bus("later", "2302", 5, -47.96)];
  assert.deepEqual(ids(journeyVehicles(option, { leg: walk, step: "go" }, vehicles, tripOf)), ["near", "mid"]);
  assert.deepEqual(journeyVehicles(option, null, vehicles, () => null), []);
});

test("on a line that comes back along the same street, the bus on its way back is not the one to take", () => {
  const line: LngLat[] = [[-48.1, LAT], [-47.8, LAT], [-48.1, LAT]];
  const stops = [-48.1, -48, -47.95, -47.8].map(at).concat({ ...at(-47.95), stopId: 1 }, { ...at(-48.1), stopId: 2 });
  const vehicles = [{ ...bus("coming", "0.092", 1, -48.02), seq: 2 }, { ...bus("back", "0.092", 2, -48.02), seq: 6 }];
  assert.deepEqual(ids(journeyVehicles(option, null, vehicles, () => ({ stops, line }))), ["coming"]);
});

test("everything that changes together frames the map once, and a new bus or step does it again", () => {
  const points: LngLat[] = [[-48, LAT], [-48.005, LAT]];
  const framing: Framing = { journey: option, stage: { leg: walk, step: "go" }, cardSnap: "half", located: true, points };
  assert.equal(needsFraming(null, framing), true);
  assert.equal(needsFraming(framing, { ...framing, stage: { leg: walk, step: "go", vehicleId: "own" }, points: [...points] }), false);
  assert.equal(needsFraming(framing, { ...framing, stage: { leg: first, step: "board" } }), true);
  assert.equal(needsFraming(framing, { ...framing, cardSnap: "peek" }), true);
  assert.equal(needsFraming(framing, { ...framing, points: [...points, [-48.02, LAT]] }), true);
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

test("a bus on another variant of the line is found by the stops of its own trip", () => {
  const usual = { stops: [-48.1, -47.8].map(at) };
  const variant = { stops: [-48.1, -48, -47.95, -47.8].map(at) };
  const route = {
    directions: [{ directionId: 0, tripId: 1, tripDetails: usual }],
    trips: [{ tripId: "7", directionId: 0, tripDetails: variant }, { tripId: 8, directionId: 0, tripDetails: null }],
  } as unknown as Parameters<typeof tripOfLeg>[0];
  const trip = tripOfLeg(route, first)!;
  assert.equal(trip, variant);
  assert.deepEqual(ids(journeyVehicles(option, null, [bus("own", "0.092", 7, -48.02)], () => ({ stops: trip.stops, line: LINE }))), ["own"]);
  assert.equal(tripOfLeg(route, { ...first, tripId: 8 }), usual, "its own stops did not come");
  assert.equal(tripOfLeg(undefined, first), null);
});
