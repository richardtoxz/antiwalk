// Geometry for animating vehicles between GPS fixes along their route.
// Coordinates are [lng, lat]. Distances use an equirectangular approximation,
// which is accurate to well under a meter at city scale.

export type LngLat = [number, number];

const EARTH_RADIUS_M = 6371000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

function isFinitePoint(point: LngLat | undefined): point is LngLat {
  return Boolean(point && Number.isFinite(point[0]) && Number.isFinite(point[1]));
}

/** Local planar offset of b from a, in meters (east, north). */
function offset(a: LngLat, b: LngLat): [number, number] {
  const x = toRad(b[0] - a[0]) * Math.cos(toRad((a[1] + b[1]) / 2)) * EARTH_RADIUS_M;
  const y = toRad(b[1] - a[1]) * EARTH_RADIUS_M;
  return [x, y];
}

export function distanceMeters(a: LngLat, b: LngLat): number {
  if (!isFinitePoint(a) || !isFinitePoint(b)) return 0;
  const [x, y] = offset(a, b);
  return Math.hypot(x, y);
}

/** Compass bearing from a to b, 0 = north, clockwise, in [0, 360). */
export function bearing(a: LngLat, b: LngLat): number {
  const [x, y] = offset(a, b);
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
    const [bx, by] = offset(a, b);
    const length2 = bx * bx + by * by;
    if (!Number.isFinite(length2) || length2 === 0) continue;
    const [px, py] = offset(a, p);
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
 * direction the route runs there. GPS drifts a few meters sideways and the reported
 * heading is often off, while the route is drawn along the street, so both come from
 * the route. When the route passes the same place twice (loops, roundabouts, or a
 * street used both ways), the pass that continues from `previousAlong` wins over the nearest one.
 */
export function snapToRoute(
  line: LngLat[],
  p: LngLat,
  { maxMeters = 50, previousAlong }: { maxMeters?: number; previousAlong?: number } = {},
): RouteSnap | null {
  if (line.length < 2 || !isFinitePoint(p)) return null;
  // Best position of each directional stretch of route that comes within maxMeters of the fix.
  const passes: PassCandidate[] = [];
  let pass: PassCandidate | null = null;
  let walked = 0;

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    if (!isFinitePoint(a) || !isFinitePoint(b)) continue;
    const [bx, by] = offset(a, b);
    const length2 = bx * bx + by * by;
    if (!Number.isFinite(length2) || length2 === 0) continue;
    const segment = Math.sqrt(length2);
    const ux = bx / segment;
    const uy = by / segment;
    const [px, py] = offset(a, p);
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / length2));
    const distance = Math.hypot(px - t * bx, py - t * by);

    if (Number.isFinite(distance) && distance <= maxMeters) {
      // Split passes when the route reverses (> 90 deg from the pass entry or previous segment),
      // separating outbound/inbound legs even on tight U-turns and roundabouts <= 50m.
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

  // Without history the nearest pass wins. With it, going backwards costs a lot and
  // jumping far ahead a little, so a bus keeps following the pass it was on.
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

export type PathSnap = Pick<LinePosition, "index" | "along" | "distance">;

export interface PathOptions {
  /** Points farther than this from the line are not snapped to it. */
  maxSnapMeters?: number;
  /** Longer stretches along the line fall back to a straight move. */
  maxAlongMeters?: number;
  /** Pre-resolved start snap (e.g. from snapToRoute with previousAlong). */
  fromSnap?: PathSnap | null;
  /** Pre-resolved end snap (e.g. from snapToRoute with previousAlong). */
  toSnap?: PathSnap | null;
}

/**
 * Path a vehicle follows from `from` to `to`. When both points sit on the route
 * and the vehicle moves forward along it, the path follows the route's vertices;
 * otherwise it is a straight segment. Accepts pre-resolved `fromSnap`/`toSnap`
 * (either via options or positional arguments) so loops and two-way streets stay on the right pass.
 */
export function pathBetween(
  line: LngLat[] | undefined,
  from: LngLat,
  to: LngLat,
  optionsOrMaxAlong: PathOptions | number = {},
  fromSnapArg?: PathSnap | null,
  toSnapArg?: PathSnap | null,
): LngLat[] {
  const maxSnapMeters = typeof optionsOrMaxAlong === "number" ? 60 : (optionsOrMaxAlong.maxSnapMeters ?? 60);
  const maxAlongMeters = typeof optionsOrMaxAlong === "number" ? optionsOrMaxAlong : (optionsOrMaxAlong.maxAlongMeters ?? 3000);
  const fromSnap = typeof optionsOrMaxAlong === "number" ? fromSnapArg : (optionsOrMaxAlong.fromSnap ?? fromSnapArg);
  const toSnap = typeof optionsOrMaxAlong === "number" ? toSnapArg : (optionsOrMaxAlong.toSnap ?? toSnapArg);

  if (!line || line.length < 2) return [from, to];
  const a = fromSnap ?? locateOnLine(line, from);
  if (!a || !Number.isFinite(a.along) || a.distance > maxSnapMeters) return [from, to];
  const b = toSnap ?? snapToRoute(line, to, { maxMeters: maxSnapMeters, previousAlong: a.along }) ?? locateOnLine(line, to);
  if (!b || !Number.isFinite(b.along) || b.distance > maxSnapMeters) return [from, to];
  if (b.index < a.index) return [from, to];
  const along = b.along - a.along;
  if (!Number.isFinite(along) || along <= 0 || along > maxAlongMeters) return [from, to];

  const path: LngLat[] = [from];
  const startIndex = Math.max(0, a.index + 1);
  const endIndex = Math.min(line.length - 1, b.index);
  for (let i = startIndex; i <= endIndex; i++) {
    if (isFinitePoint(line[i])) path.push(line[i]);
  }
  path.push(to);
  return path;
}

export function pathLength(path: LngLat[]): number {
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    if (!isFinitePoint(path[i]) || !isFinitePoint(path[i + 1])) continue;
    total += distanceMeters(path[i], path[i + 1]);
  }
  return total;
}

export interface PreparedPath {
  readonly points: readonly LngLat[];
  /** Cumulative distance from the start of the path at each vertex, in meters. */
  readonly cumulative: readonly number[];
  /** Pre-computed compass bearing for each segment i -> i+1 (null for zero-length segments). */
  readonly headings: readonly (number | null)[];
  readonly totalLength: number;
}

/** Pre-computes cumulative distances and bearings once so 60fps animation frames avoid trigonometry. */
export function preparePath(path: readonly LngLat[]): PreparedPath {
  const points: LngLat[] = [];
  for (const point of path) {
    if (isFinitePoint(point)) points.push(point);
  }
  if (points.length === 0) {
    return { points, cumulative: [], headings: [], totalLength: 0 };
  }
  const cumulative: number[] = [0];
  const headings: (number | null)[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const [dx, dy] = offset(points[i], points[i + 1]);
    const segment = Math.hypot(dx, dy);
    if (Number.isFinite(segment) && segment > 0) {
      total += segment;
      headings.push(((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360);
    } else {
      headings.push(null);
    }
    cumulative.push(total);
  }
  return { points, cumulative, headings, totalLength: total };
}

/** O(log N) lookup of point and direction at fraction (0..1) along a PreparedPath, without trig calls. */
export function pointAlongPrepared(prepared: PreparedPath, fraction: number): { point: LngLat; heading: number | null } {
  const { points, cumulative, headings, totalLength } = prepared;
  if (points.length === 0) return { point: [0, 0], heading: null };
  if (points.length === 1) return { point: points[0], heading: null };
  if (totalLength <= 0 || !Number.isFinite(totalLength)) {
    return { point: points[points.length - 1], heading: null };
  }

  const clamped = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  if (clamped <= 0) {
    let firstHeading: number | null = null;
    for (let i = 0; i < headings.length; i++) {
      if (headings[i] !== null) {
        firstHeading = headings[i];
        break;
      }
    }
    return { point: points[0], heading: firstHeading };
  }
  if (clamped >= 1) {
    let lastHeading: number | null = null;
    for (let i = headings.length - 1; i >= 0; i--) {
      if (headings[i] !== null) {
        lastHeading = headings[i];
        break;
      }
    }
    return { point: points[points.length - 1], heading: lastHeading };
  }

  const target = clamped * totalLength;
  let lo = 0;
  let hi = points.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cumulative[mid + 1] < target) lo = mid + 1;
    else hi = mid;
  }

  const startDist = cumulative[lo];
  const segment = cumulative[lo + 1] - startDist;
  const a = points[lo];
  const b = points[lo + 1];
  const t = segment > 0 ? Math.max(0, Math.min(1, (target - startDist) / segment)) : 1;
  return {
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    heading: headings[lo],
  };
}

/** Point and travel direction at a fraction (0..1) of the path length. */
export function pointAlong(path: LngLat[], fraction: number): { point: LngLat; heading: number | null } {
  if (path.length === 0) return { point: [0, 0], heading: null };
  return pointAlongPrepared(preparePath(path), fraction);
}

/** Ease-out cubic: fast start, gentle arrival. */
export const easeOut = (k: number) => {
  const clamped = Number.isFinite(k) ? Math.max(0, Math.min(1, k)) : 0;
  return 1 - Math.pow(1 - clamped, 3);
};
