// Pure city-scale route geometry shared by both transport and map layers.
// Coordinates are [lng, lat]. Distances use an equirectangular approximation,
// accurate to well under a meter at city scale.

export type LngLat = [number, number];

const EARTH_RADIUS_M = 6371000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function isFinitePoint(point: LngLat | undefined): point is LngLat {
  return Boolean(point && Number.isFinite(point[0]) && Number.isFinite(point[1]));
}

/** Local planar offset of b from a, in meters (east, north). */
export function offsetMeters(a: LngLat, b: LngLat): [number, number] {
  const x = toRad(b[0] - a[0]) * Math.cos(toRad((a[1] + b[1]) / 2)) * EARTH_RADIUS_M;
  const y = toRad(b[1] - a[1]) * EARTH_RADIUS_M;
  return [x, y];
}

export function distanceMeters(a: LngLat, b: LngLat): number {
  if (!isFinitePoint(a) || !isFinitePoint(b)) return 0;
  const [x, y] = offsetMeters(a, b);
  return Math.hypot(x, y);
}

/** Compass bearing from a to b, 0 = north, clockwise, in [0, 360). */
export function bearing(a: LngLat, b: LngLat): number {
  const [x, y] = offsetMeters(a, b);
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

export interface LinePosition {
  /** Index of the segment start vertex. */
  index: number;
  /** Position inside the segment, 0..1. */
  t: number;
  /** Distance from the point to the line, meters. */
  distance: number;
  /** Distance along the line from its start, meters. */
  along: number;
  point: LngLat;
}

/** Nearest position on a polyline. Returns null for lines with fewer than two valid vertices. */
export function locateOnLine(line: LngLat[], p: LngLat): LinePosition | null {
  if (line.length < 2 || !isFinitePoint(p)) return null;
  let best: LinePosition | null = null;
  let walked = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    if (!isFinitePoint(a) || !isFinitePoint(b)) continue;
    const [bx, by] = offsetMeters(a, b);
    const length2 = bx * bx + by * by;
    if (!Number.isFinite(length2) || length2 === 0) continue;
    const [px, py] = offsetMeters(a, p);
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / length2));
    const distance = Math.hypot(px - t * bx, py - t * by);
    const segment = Math.sqrt(length2);
    if (!Number.isFinite(distance) || !Number.isFinite(segment)) continue;
    if (!best || distance < best.distance) {
      best = {
        index: i,
        t,
        distance,
        along: walked + t * segment,
        point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
      };
    }
    walked += segment;
  }
  return best;
}

export interface RouteSnap {
  /** Index of the segment start vertex on the route. */
  index: number;
  /** Position inside the segment, 0..1. */
  t: number;
  /** The fix moved onto the route. */
  point: LngLat;
  /** Direction of travel of the route at that point, 0 = north. */
  heading: number;
  /** Distance along the route from its start, meters. */
  along: number;
  /** How far the fix was from the route, meters. */
  distance: number;
}

interface PassCandidate extends LinePosition {
  heading: number;
  refUx: number;
  refUy: number;
  prevUx: number;
  prevUy: number;
}

/**
 * Where a GPS fix sits on its route: the nearest point within `maxMeters`, and the
 * direction the route runs there. When the route passes the same place twice (loops,
 * roundabouts, or a street used both ways), the pass that continues from `previousAlong`
 * wins over the nearest one.
 */
export function snapToRoute(
  line: LngLat[],
  p: LngLat,
  { maxMeters = 50, previousAlong }: { maxMeters?: number; previousAlong?: number } = {},
): RouteSnap | null {
  if (line.length < 2 || !isFinitePoint(p)) return null;
  const passes: PassCandidate[] = [];
  let pass: PassCandidate | null = null;
  let walked = 0;

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    if (!isFinitePoint(a) || !isFinitePoint(b)) continue;
    const [bx, by] = offsetMeters(a, b);
    const length2 = bx * bx + by * by;
    if (!Number.isFinite(length2) || length2 === 0) continue;
    const segment = Math.sqrt(length2);
    const ux = bx / segment;
    const uy = by / segment;
    const [px, py] = offsetMeters(a, p);
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / length2));
    const distance = Math.hypot(px - t * bx, py - t * by);

    if (Number.isFinite(distance) && distance <= maxMeters) {
      if (pass && (ux * pass.refUx + uy * pass.refUy < -1e-9 || ux * pass.prevUx + uy * pass.prevUy < -1e-9)) {
        passes.push(pass);
        pass = null;
      }

      if (!pass) {
        pass = {
          index: i,
          t,
          distance,
          along: walked + t * segment,
          point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
          heading: bearing(a, b),
          refUx: ux,
          refUy: uy,
          prevUx: ux,
          prevUy: uy,
        };
      } else {
        pass.prevUx = ux;
        pass.prevUy = uy;
        if (distance < pass.distance) {
          pass.index = i;
          pass.t = t;
          pass.distance = distance;
          pass.along = walked + t * segment;
          pass.point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          pass.heading = bearing(a, b);
        }
      }
    } else if (pass) {
      passes.push(pass);
      pass = null;
    }
    walked += segment;
  }
  if (pass) passes.push(pass);
  if (!passes.length) return null;

  const cost = (candidate: LinePosition) => {
    if (previousAlong === undefined) return candidate.distance;
    const progress = candidate.along - previousAlong;
    return candidate.distance + (progress < -50 ? 1000 : Math.abs(progress) * 0.05);
  };
  const best = passes.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return {
    index: best.index,
    t: best.t,
    point: best.point,
    heading: best.heading,
    along: best.along,
    distance: best.distance,
  };
}
