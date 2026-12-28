// Geometry for animating vehicles between GPS fixes along their route.
// Core city-scale primitives live in lib/geo/route-geometry.ts so transport
// and map layers share them without circular dependencies.
import {
  bearing,
  distanceMeters,
  isFinitePoint,
  locateOnLine,
  offsetMeters,
  snapToRoute,
  type LinePosition,
  type LngLat,
  type RouteSnap,
} from "../geo/route-geometry.ts";

export {
  bearing,
  distanceMeters,
  locateOnLine,
  snapToRoute,
  type LinePosition,
  type LngLat,
  type RouteSnap,
};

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

/** The stretch of the line that goes through the stops, in order. Straight between two stops where the line does not take from one to the other. */
export function pathThrough(line: LngLat[], stops: LngLat[]): LngLat[] {
  let last = snapToRoute(line, stops[0], { maxMeters: 60 });
  const path = [last?.point ?? stops[0]];
  for (const stop of stops.slice(1)) {
    const next = snapToRoute(line, stop, { maxMeters: 60, previousAlong: last?.along });
    const from = path[path.length - 1];
    const to = next?.point ?? stop;
    path.push(
      ...(last && next
        ? pathBetween(line, from, to, { fromSnap: last, toSnap: next, maxAlongMeters: 3 * distanceMeters(from, to) + 1000 })
        : [from, to]
      ).slice(1),
    );
    last = next;
  }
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
    const [dx, dy] = offsetMeters(points[i], points[i + 1]);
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
