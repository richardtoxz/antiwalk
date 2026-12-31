import assert from "node:assert/strict";
import test from "node:test";
import { WALK_ARRIVED_METERS, walkMetersLeft } from "../lib/navigation/walk-progress.ts";
import type { JourneyLeg } from "../lib/transport/journeys.ts";

// Some 500 m north to south; the server counts 650 m by the streets.
const METER = 1 / 111_195;
const from = { name: "Casa", lat: -15.8, lng: -47.9 };
const to = { name: "Universidade", lat: -15.8 - 500 * METER, lng: -47.9 };
const walk: JourneyLeg = {
  mode: "walk",
  from,
  to,
  departureAt: "2026-12-28T12:00:00.000-03:00",
  arrivalAt: "2026-12-28T12:09:00.000-03:00",
  source: "estimated",
  distanceMeters: 650,
  path: [[from.lng, from.lat], [to.lng, to.lat]],
};
const after = (meters: number, east = 0) => ({ lat: from.lat - meters * METER, lng: from.lng + east * METER });

test("the walk left goes down along the way, until the arrival", () => {
  assert.equal(walkMetersLeft(walk, after(0)), 650);
  assert.equal(walkMetersLeft(walk, after(250)), 330);
  assert.equal(walkMetersLeft(walk, after(250, 40)), 330, "GPS off by some meters");
  assert.ok(walkMetersLeft(walk, after(470)) > WALK_ARRIVED_METERS);
  assert.ok(walkMetersLeft(walk, after(485)) <= WALK_ARRIVED_METERS);
});

test("a measured path counts its turns, and leaving it counts from the new place", () => {
  const corner: [number, number] = [from.lng + 300 * METER, from.lat];
  const turning = { ...walk, distanceMeters: 800, path: [[from.lng, from.lat], corner, [corner[0], to.lat]] as [number, number][], to: { ...to, lng: corner[0] } };
  const left = walkMetersLeft(turning, { lat: from.lat, lng: from.lng + 150 * METER });
  assert.ok(left >= 640 && left <= 660, String(left));
  assert.equal(walkMetersLeft(walk, after(-1000)), 1950, "far from the path");
});
