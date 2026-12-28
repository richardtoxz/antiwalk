import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bearing,
  distanceMeters,
  easeOut,
  locateOnLine,
  pathBetween,
  pathThrough,
  pathLength,
  pointAlong,
  pointAlongPrepared,
  preparePath,
  snapToRoute,
  type LngLat,
} from '../lib/map/vehicle-motion.ts';

// A route in Brasília going east, then north (about 100 m per leg).
const line: LngLat[] = [[-47.9000, -15.8000], [-47.8990, -15.8000], [-47.8990, -15.7990]];

test('distances and bearings follow the compass', () => {
  assert.ok(Math.abs(distanceMeters(line[0], line[1]) - 107) < 2);
  assert.ok(Math.abs(bearing(line[0], line[1]) - 90) < 0.5);
  assert.ok(Math.abs(bearing(line[1], line[2]) - 0) < 0.5);
  assert.ok(Math.abs(bearing(line[1], line[0]) - 270) < 0.5);
});

test('a point is located on the nearest segment', () => {
  const at = locateOnLine(line, [-47.8995, -15.79998])!;
  assert.equal(at.index, 0);
  assert.ok(at.distance < 5);
  assert.ok(Math.abs(at.along - 53.5) < 2);
  assert.equal(locateOnLine([line[0]], line[0]), null);
});

test('forward moves follow the route around corners', () => {
  const from: LngLat = [-47.8995, -15.8000];
  const to: LngLat = [-47.8990, -15.7995];
  const path = pathBetween(line, from, to);
  assert.deepEqual(path, [from, line[1], to]);
  assert.ok(pathLength(path) > distanceMeters(from, to));
});

test('backward, off-route and very long moves go straight', () => {
  const ahead: LngLat = [-47.8990, -15.7995];
  const behind: LngLat = [-47.8995, -15.8000];
  assert.deepEqual(pathBetween(line, ahead, behind), [ahead, behind]);
  const offRoute: LngLat = [-47.8950, -15.8050];
  assert.deepEqual(pathBetween(line, behind, offRoute), [behind, offRoute]);
  assert.deepEqual(pathBetween(line, behind, ahead, { maxAlongMeters: 10 }), [behind, ahead]);
  assert.deepEqual(pathBetween(undefined, behind, ahead), [behind, ahead]);
});

test('points along a path carry the travel direction', () => {
  const path: LngLat[] = [line[0], line[1], line[2]];
  const start = pointAlong(path, 0);
  assert.deepEqual(start.point, line[0]);
  assert.ok(Math.abs(start.heading! - 90) < 0.5);
  const end = pointAlong(path, 1);
  assert.deepEqual(end.point, line[2]);
  assert.ok(Math.abs(end.heading! - 0) < 0.5);
  assert.equal(pointAlong([line[0], line[0]], 0.5).heading, null);
});

test('easing stays within bounds', () => {
  assert.equal(easeOut(0), 0);
  assert.equal(easeOut(1), 1);
  assert.equal(easeOut(2), 1);
  assert.equal(easeOut(Number.NaN), 0);
  assert.ok(easeOut(0.5) > 0.5);
});

test('a fix beside the route is moved onto it and takes the street direction', () => {
  // About 12 m north of the eastbound leg, as GPS drift often reports.
  const snap = snapToRoute(line, [-47.8995, -15.79989])!;
  assert.ok(snap.distance > 10 && snap.distance < 14);
  assert.ok(Math.abs(snap.point[1] - -15.8) < 1e-9);
  assert.ok(Math.abs(snap.heading - 90) < 0.5);
  assert.equal(snapToRoute(line, [-47.8950, -15.8050]), null);
  assert.equal(snapToRoute([line[0]], line[0]), null);
});

test('on a street used both ways the bus stays on the pass it was following', () => {
  // Out along a street and back on the same street, 6 m apart.
  const outAndBack: LngLat[] = [[-47.9000, -15.8000], [-47.8980, -15.8000], [-47.8980, -15.80005], [-47.9000, -15.80005]];
  const fix: LngLat = [-47.8990, -15.80003];
  const out = snapToRoute(outAndBack, fix, { previousAlong: 50 })!;
  assert.ok(Math.abs(out.heading - 90) < 0.5);
  const back = snapToRoute(outAndBack, fix, { previousAlong: 300 })!;
  assert.ok(Math.abs(back.heading - 270) < 0.5);
  assert.ok(back.along > out.along);
});

test('snapToRoute splits passes on direction reversal inside tight roundabouts <= 50m', () => {
  // Smooth roundabout turnaround of ~24m diameter: EVERY segment around the bend is within 50m of the fix.
  const roundabout: LngLat[] = [
    [-47.9000, -15.8000], // eastbound approach (~107m)
    [-47.8990, -15.8000], // enter roundabout
    [-47.8989, -15.80006], // SE
    [-47.8989, -15.80015], // S
    [-47.8990, -15.80021], // SW
    [-47.9000, -15.80021], // westbound return (~107m)
  ];
  // Fix 15m before the roundabout, slightly closer to the westbound lane (6m south of eastbound, 17m north of westbound — or vice-versa).
  const nearTurnFix: LngLat = [-47.89915, -15.80012];
  const outbound = snapToRoute(roundabout, nearTurnFix, { previousAlong: 75 })!;
  const inbound = snapToRoute(roundabout, nearTurnFix, { previousAlong: 145 })!;

  assert.ok(Math.abs(outbound.heading - 90) < 5, `expected eastbound heading, got ${outbound.heading}`);
  assert.ok(Math.abs(inbound.heading - 270) < 5, `expected westbound heading, got ${inbound.heading}`);
  assert.ok(inbound.along > outbound.along);
});

test('pathBetween with fromSnap/toSnap stays on the right pass on circular and two-way routes', () => {
  // Two-way street with a turnaround loop at the east end.
  const twoWay: LngLat[] = [
    [-47.9000, -15.8000],  // 0 -> 1: eastbound (~214m)
    [-47.8980, -15.8000],  // 1 -> 2: turnaround south (~11m)
    [-47.8980, -15.8001],  // 2 -> 3: westbound (~214m)
    [-47.9000, -15.8001],
  ];

  // Bus goes around the turnaround: from near eastbound end to near westbound start.
  const fromOut: LngLat = [-47.8984, -15.80001];
  const toBack: LngLat = [-47.8985, -15.80006]; // still geographically closer to outbound if snapped blindly!
  const fromSnap = snapToRoute(twoWay, fromOut, { previousAlong: 150 })!;
  const toSnap = snapToRoute(twoWay, toBack, { previousAlong: fromSnap.along + 70 })!;

  const aroundTurnPositional = pathBetween(twoWay, fromSnap.point, toSnap.point, 3000, fromSnap, toSnap);
  assert.deepEqual(aroundTurnPositional, [fromSnap.point, twoWay[1], twoWay[2], toSnap.point]);

  const aroundTurnOptions = pathBetween(twoWay, fromSnap.point, toSnap.point, { fromSnap, toSnap });
  assert.deepEqual(aroundTurnOptions, [fromSnap.point, twoWay[1], twoWay[2], toSnap.point]);

  // Continuing on the return leg does not loop back around the turnaround.
  const nextBackFix: LngLat = [-47.8995, -15.80004]; // slightly closer to outbound lane!
  const nextBackSnap = snapToRoute(twoWay, nextBackFix, { previousAlong: toSnap.along })!;
  const returnLegPath = pathBetween(twoWay, toSnap.point, nextBackSnap.point, 3000, toSnap, nextBackSnap);
  assert.deepEqual(returnLegPath, [toSnap.point, nextBackSnap.point]);
});

test('pathThrough follows the line from stop to stop and goes straight where the line does not', () => {
  // A square block walked almost twice: the first corner is also passed at the end.
  const block: LngLat[] = [[-47.9, -15.8], [-47.89, -15.8], [-47.89, -15.79], [-47.9, -15.79], [-47.9, -15.8], [-47.91, -15.8]];
  const round = (path: LngLat[]) => path.map(([lng, lat]) => [Number(lng.toFixed(4)), Number(lat.toFixed(4))]);

  // Stops stand by the road, a few meters away from the line.
  const path = pathThrough(block, [[-47.895, -15.8001], [-47.895, -15.7899], [-47.905, -15.8001]]);
  assert.deepEqual(round(path), [
    [-47.895, -15.8], [-47.89, -15.8], [-47.89, -15.79], [-47.895, -15.79], [-47.9, -15.79], [-47.9, -15.8], [-47.905, -15.8],
  ]);

  const away: LngLat = [-47.88, -15.78];
  assert.deepEqual(round(pathThrough(block, [[-47.895, -15.8], away])), [[-47.895, -15.8], away]);
  // Against the direction of the line.
  assert.deepEqual(round(pathThrough(block.slice(0, 3), [[-47.89, -15.795], [-47.895, -15.8]])), [[-47.89, -15.795], [-47.895, -15.8]]);
});

test('locateOnLine and snapToRoute ignore NaN vertices and zero-length segments without poisoning walked', () => {
  const dirtyLine: LngLat[] = [
    [-47.9000, -15.8000],
    [-47.9000, -15.8000], // zero-length duplicate
    [Number.NaN, -15.8000], // corrupt vertex
    [-47.8990, -15.8000],
    [-47.8990, -15.7990],
  ];
  const query: LngLat = [-47.8990, -15.7995];
  const located = locateOnLine(dirtyLine, query)!;
  assert.ok(located !== null);
  assert.equal(located.index, 3);
  assert.ok(Number.isFinite(located.along));
  assert.ok(located.distance < 1);

  const snapped = snapToRoute(dirtyLine, query)!;
  assert.ok(snapped !== null);
  assert.ok(Number.isFinite(snapped.along));
  assert.ok(Math.abs(snapped.heading - 0) < 1);

  // Pure zero-length polyline returns null cleanly.
  assert.equal(locateOnLine([line[0], line[0]], line[0]), null);
  assert.equal(snapToRoute([line[0], line[0]], line[0]), null);
  assert.equal(locateOnLine(line, [Number.NaN, -15.8]), null);
});

test('preparePath and pointAlongPrepared match pointAlong and handle empty, NaN, and zero-length paths', () => {
  const path: LngLat[] = [line[0], line[1], line[2]];
  const prepared = preparePath(path);
  assert.ok(Math.abs(prepared.totalLength - pathLength(path)) < 1e-6);

  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const a = pointAlong(path, fraction);
    const b = pointAlongPrepared(prepared, fraction);
    assert.ok(Math.abs(a.point[0] - b.point[0]) < 1e-12);
    assert.ok(Math.abs(a.point[1] - b.point[1]) < 1e-12);
    assert.equal(a.heading, b.heading);
  }

  // Empty path never throws or produces undefined coordinates.
  assert.deepEqual(pointAlong([], 0.5), { point: [0, 0], heading: null });
  assert.deepEqual(pointAlongPrepared(preparePath([]), 0.5), { point: [0, 0], heading: null });

  // NaN fraction falls back safely to start point without producing NaN coordinates.
  const nanFrac = pointAlongPrepared(prepared, Number.NaN);
  assert.deepEqual(nanFrac.point, line[0]);
  assert.ok(Number.isFinite(nanFrac.point[0]) && Number.isFinite(nanFrac.point[1]));

  // Duplicate vertices and embedded NaN points still interpolate cleanly with valid heading.
  const paddedPath: LngLat[] = [line[0], line[0], [Number.NaN, Number.NaN], line[1], line[1], line[2], line[2]];
  const paddedPrepared = preparePath(paddedPath);
  const start = pointAlongPrepared(paddedPrepared, 0);
  const mid = pointAlongPrepared(paddedPrepared, 0.5);
  const end = pointAlongPrepared(paddedPrepared, 1);
  assert.deepEqual(start.point, line[0]);
  assert.ok(Math.abs(start.heading! - 90) < 0.5);
  assert.ok(Number.isFinite(mid.point[0]) && Number.isFinite(mid.point[1]));
  assert.deepEqual(end.point, line[2]);
  assert.ok(Math.abs(end.heading! - 0) < 0.5);
});
