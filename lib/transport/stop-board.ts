// Multi-line stop departure board client and pure commuter transit helpers
// (catchability, live vehicle projection onto stop timelines, and headway / bus-bunching analysis).
import { distanceMeters, snapToRoute, type LngLat } from "../geo/route-geometry.ts";
import { fetchJson } from "./http.ts";
import { timeWithDay, type Arrival, type ArrivalsResponse } from "./journeys.ts";
import { EXPIRED_POSITION_MS, positionQuality, type PositionQuality } from "./quality.ts";
import type { StopTimetable } from "./timetable.ts";
import type { BusStop, BusVehicle } from "./types";

// What a bus takes on DF streets, measured on recorded positions.
const BUS_MINUTES_PER_KM = 1;
const BUS_MINUTES_PER_STOP = 35 / 60;
const WALKING_SPEED_MPM = 80;
const STOP_SNAP_MAX_METERS = 150;
const VEHICLE_SNAP_MAX_METERS = 120;
const BUNCH_DISTANCE_METERS = 400;
const BUNCH_GAP_MINUTES = 2;
const LARGE_GAP_MINUTES = 10;
const ARRIVAL_BUNCH_MINUTES = 2;
const ARRIVAL_LARGE_GAP_MINUTES = 12;

export interface StopBoardArrivalsResponse extends ArrivalsResponse {
  stopId?: string | number;
}

export function stopBoardQueryKey(stopId: number) {
  return ["bus", "stop-board", stopId] as const;
}

/**
 * Fetches upcoming arrivals across ALL bus lines serving a stop (no routeId filter),
 * matching websocket-serverDF GET /stops/:stopId/arrivals. The server locates the next buses by GPS.
 */
export function getStopBoardArrivals(
  stopId: number,
  signal?: AbortSignal,
): Promise<StopBoardArrivalsResponse> {
  if (!Number.isSafeInteger(stopId) || stopId <= 0) {
    return Promise.reject(new RangeError("Invalid stopId for stop board arrivals"));
  }
  return fetchJson<StopBoardArrivalsResponse>(`/stops/${stopId}/arrivals?live=true`, {
    signal,
    timeoutMs: 20000,
  });
}

/** Minutes until an arrival by this device's clock, or as the server counted before the clock is known. */
export function minutesUntil(arrival: Arrival, now: number): number {
  const at = Date.parse(arrival.arrivalAt);
  return now > 0 && Number.isFinite(at) ? Math.ceil((at - now) / 60_000) : arrival.minutes;
}

/** Arrivals still to come, soonest first, without the live ones whose GPS got old. */
export function upcomingArrivals(arrivals: readonly Arrival[], now: number): Arrival[] {
  return arrivals
    .filter((arrival) => {
      if (now <= 0) return true;
      const observedAt = Date.parse(arrival.observedAt ?? "");
      return (
        Date.parse(arrival.arrivalAt) >= now - 30_000 &&
        (arrival.source === "scheduled" || now - observedAt <= EXPIRED_POSITION_MS)
      );
    })
    .sort((a, b) => Date.parse(a.arrivalAt) - Date.parse(b.arrivalAt) || a.minutes - b.minutes);
}

/** Every bus of an answer went by since it was asked: it says nothing about the ones to come. */
export function ranOut({ arrivals, calculatedAt }: ArrivalsResponse, now: number): boolean {
  return arrivals.length > 0 && now - Date.parse(calculatedAt) > 60_000 && upcomingArrivals(arrivals, now).length === 0;
}

// A bus waits at most minutes at its first stop, and the loops of the DF take more than an hour.
const LOOP_MS = 30 * 60_000;

/** False for a bus that ends its trip at the stop: the answer of a line has them, the timetable of the stop does not. */
export function canBoard(arrival: Arrival, timetable: StopTimetable | undefined): boolean {
  const ofLine = (timetable?.lines ?? []).filter(({ line }) => line === arrival.line);
  if (ofLine.length === 0) return true;
  const sameWay = ofLine.filter(({ headsign }) => headsign === arrival.headsign);
  const start = Date.parse(arrival.startsAt ?? "");
  // On a loop both ends have the same destination: a bus that started here is back for the end.
  const startedHere = sameWay.some(({ departures }) => departures.some((at) => Date.parse(at) === start));
  return sameWay.length > 0 && !(startedHere && Date.parse(arrival.arrivalAt) - start > LOOP_MS);
}

/** The next departures in one line of text, like "0.110 em 4 min · 0.147 em 12 min". */
export function nextDeparturesLabel(arrivals: readonly Arrival[], now: number, limit = 3): string {
  return upcomingArrivals(arrivals, now)
    .slice(0, limit)
    .map((arrival) => {
      const minutes = minutesUntil(arrival, now);
      return `${arrival.line} ${minutes <= 0 ? "agora" : `em ${minutes} min`}`;
    })
    .join(" · ");
}

/** The bus after an empty board, like "0.110 amanhã às 04:27", or nothing once it has passed. */
export function nextBusLabel(next: Arrival | null | undefined, now: number, link = " "): string {
  return next && Date.parse(next.arrivalAt) >= now - 30_000 ? `${next.line}${link}${timeWithDay(next.arrivalAt, now)}` : "";
}

/** Walking time in minutes at ~80 m/min urban walking speed, or null for invalid input. */
export function walkingMinutesFromMeters(
  distanceMeters: number | null | undefined,
): number | null {
  if (distanceMeters == null || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return null;
  }
  return Math.round(distanceMeters / WALKING_SPEED_MPM);
}

export type CatchabilityResult =
  | { status: "missed"; label: string }
  | { status: "hurry"; label: string }
  | { status: "leave-in"; leaveInMinutes: number; label: string }
  | { status: "plenty"; label: string };

/** Evaluates whether the rider can catch an arriving bus given walking time to the stop. */
export function evaluateCatchability(
  arrivalMinutes: number,
  walkMinutes: number | null | undefined,
): CatchabilityResult | null {
  if (
    walkMinutes == null ||
    !Number.isFinite(walkMinutes) ||
    walkMinutes < 0 ||
    !Number.isFinite(arrivalMinutes)
  ) {
    return null;
  }

  if (arrivalMinutes < walkMinutes) {
    return { status: "missed", label: "Não dá tempo" };
  }

  if (arrivalMinutes <= walkMinutes + 1) {
    return { status: "hurry", label: "Saia agora" };
  }

  const slack = arrivalMinutes - walkMinutes;
  if (slack <= 15) {
    const leaveInMinutes = Math.max(1, Math.round(slack));
    return {
      status: "leave-in",
      leaveInMinutes,
      label: `Saia em ${leaveInMinutes} min`,
    };
  }

  return { status: "plenty", label: "Dá tempo com folga" };
}

/** What OpenStreetMap says about a stop. Null is unknown, not absent. */
export interface StopInfrastructure {
  shelter: boolean | null;
  bench: boolean | null;
}

export function getStopInfrastructure(stopId: number, signal?: AbortSignal): Promise<StopInfrastructure> {
  return fetchJson(`/stops/${stopId}/infrastructure`, { signal });
}

export function stopInfrastructureLabel({ shelter, bench }: StopInfrastructure): string {
  return [
    shelter === true && "Com abrigo",
    shelter === false && "Sem abrigo",
    bench === true && "Com banco",
    bench === false && "Sem banco",
  ].filter(Boolean).join(" · ");
}

export interface ProjectedVehicle {
  vehicleId: string;
  along: number;
  /** Index of the last stop the bus already passed, or -1 if before the first stop. */
  afterStopIndex: number;
  /** Index of the next stop ahead of the bus, or null if past the final stop. */
  nextStopIndex: number | null;
  distanceToNextStopMeters: number;
  quality: PositionQuality;
  delayMinutes: number | null;
  wheelchairAccessible: boolean | null;
  crowding: BusVehicle["crowding"];
}

type ProjectableStop = Pick<BusStop, "stopId" | "lat" | "lng" | "name">;
type ProjectableVehicle = Pick<
  BusVehicle,
  | "vehicleId"
  | "lat"
  | "lng"
  | "observedAt"
  | "delayMinutes"
  | "delaySeconds"
  | "wheelchairAccessible"
  | "crowding"
  | "seq"
>;

function extractDelayMinutes(
  vehicle: Pick<BusVehicle, "delayMinutes" | "delaySeconds">,
): number | null {
  if (typeof vehicle.delayMinutes === "number" && Number.isFinite(vehicle.delayMinutes)) {
    return Math.round(vehicle.delayMinutes);
  }
  if (typeof vehicle.delaySeconds === "number" && Number.isFinite(vehicle.delaySeconds)) {
    return Math.round(vehicle.delaySeconds / 60);
  }
  return null;
}

/**
 * Projects non-expired buses and ordered route stops onto the route polyline ([lng, lat][]),
 * mapping each bus into its exact segment of the vertical stop timeline.
 */
export function projectVehiclesOntoStops(
  vehicles: readonly ProjectableVehicle[],
  stops: readonly ProjectableStop[],
  routeLine: LngLat[],
  now = Date.now(),
): ProjectedVehicle[] {
  if (routeLine.length < 2 || stops.length === 0 || vehicles.length === 0) {
    return [];
  }

  const projectedStops: { stopIndex: number; along: number }[] = [];
  // On a loop the first stop is also where the line ends.
  let previousAlong = 0;
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) continue;
    const snap = snapToRoute(routeLine, [stop.lng, stop.lat], {
      maxMeters: STOP_SNAP_MAX_METERS,
      previousAlong,
    });
    if (!snap) continue;
    const along = Math.max(previousAlong, snap.along);
    previousAlong = along;
    projectedStops.push({ stopIndex: i, along });
  }

  if (projectedStops.length === 0) return [];

  const projected: ProjectedVehicle[] = [];
  for (const vehicle of vehicles) {
    if (!Number.isFinite(vehicle.lat) || !Number.isFinite(vehicle.lng)) continue;
    const quality = positionQuality(vehicle, now);
    if (quality === "expired") continue;

    const { seq } = vehicle; // The next stop, counted from 1.
    const snap = snapToRoute(routeLine, [vehicle.lng, vehicle.lat], {
      maxMeters: VEHICLE_SNAP_MAX_METERS,
      previousAlong: seq == null ? undefined : (projectedStops.findLast((stop) => stop.stopIndex < seq - 1)?.along ?? 0),
    });
    if (!snap) continue;

    let nextIdxInProjected = -1;
    for (let k = 0; k < projectedStops.length; k++) {
      if (projectedStops[k].along > snap.along) {
        nextIdxInProjected = k;
        break;
      }
    }

    let afterStopIndex: number;
    let nextStopIndex: number | null;
    let distanceToNextStopMeters: number;

    if (nextIdxInProjected === -1) {
      afterStopIndex = projectedStops[projectedStops.length - 1].stopIndex;
      nextStopIndex = null;
      distanceToNextStopMeters = 0;
    } else {
      nextStopIndex = projectedStops[nextIdxInProjected].stopIndex;
      afterStopIndex =
        nextIdxInProjected > 0 ? projectedStops[nextIdxInProjected - 1].stopIndex : -1;
      distanceToNextStopMeters = Math.max(
        0,
        Math.round(projectedStops[nextIdxInProjected].along - snap.along),
      );
    }

    projected.push({
      vehicleId: String(vehicle.vehicleId),
      along: snap.along,
      afterStopIndex,
      nextStopIndex,
      distanceToNextStopMeters,
      quality,
      delayMinutes: extractDelayMinutes(vehicle),
      wheelchairAccessible: vehicle.wheelchairAccessible ?? null,
      crowding: vehicle.crowding,
    });
  }

  return projected.sort((a, b) => a.along - b.along);
}

/**
 * How many stops the bus still has before the next time it reaches `stopId`: `0` when that is its next stop,
 * `null` when it already passed. Many lines pass the same stop twice.
 */
export function stopsAwayFrom(
  { nextStopIndex }: Pick<ProjectedVehicle, "nextStopIndex">,
  stops: readonly Pick<BusStop, "stopId">[],
  stopId: number,
): number | null {
  if (nextStopIndex === null) return null;
  const pass = stops.findIndex((stop, index) => index >= nextStopIndex && stop.stopId === stopId);
  return pass < 0 ? null : pass - nextStopIndex;
}

const NEAREST_STOP_MAX_METERS = 1000;

/** The stop of a line to board at from here, or null when none is in walking distance. */
export function nearestStop(stops: readonly ProjectableStop[], { lat, lng }: { lat: number; lng: number }) {
  let nearest: { index: number; meters: number } | null = null;
  // Nobody boards at the last stop.
  for (let index = 0; index < stops.length - 1; index++) {
    const meters = distanceMeters([lng, lat], [stops[index].lng, stops[index].lat]);
    if (meters <= (nearest?.meters ?? NEAREST_STOP_MAX_METERS)) nearest = { index, meters };
  }
  return nearest;
}

export interface HeadwayAnalysis {
  vehicleCount: number;
  bunched: boolean;
  bunchedCount: number;
  averageIntervalMinutes: number;
  largestGapMinutes: number;
  summary: string;
}

/**
 * Estimates the time between the buses of one direction, given from the start of the route to its end,
 * and detects bus bunching (convoys + service gaps).
 */
export function analyzeLineHeadway(
  buses: readonly Pick<ProjectedVehicle, "along" | "afterStopIndex">[],
): HeadwayAnalysis | null {
  if (buses.length < 2) return null;

  const gaps = buses.slice(1).map((ahead, index) => {
    const behind = buses[index];
    const meters = ahead.along - behind.along;
    const exact =
      (meters / 1000) * BUS_MINUTES_PER_KM + (ahead.afterStopIndex - behind.afterStopIndex) * BUS_MINUTES_PER_STOP;
    return { index, meters, exact, minutes: Math.round(exact) };
  });

  const averageIntervalMinutes = Math.round(gaps.reduce((sum, gap) => sum + gap.exact, 0) / gaps.length);
  const largestGapMinutes = Math.max(...gaps.map((g) => g.minutes));

  const hasTightPair = gaps.some((g) => g.meters <= BUNCH_DISTANCE_METERS);
  const hasClosePair = gaps.some(
    (g) => g.meters <= BUNCH_DISTANCE_METERS || g.minutes <= BUNCH_GAP_MINUTES,
  );
  const hasLargeGap = largestGapMinutes >= LARGE_GAP_MINUTES;

  const bunched = hasTightPair || (hasClosePair && hasLargeGap);
  const bunchedVehicles = new Set<number>();
  if (bunched) {
    for (const gap of gaps) {
      if (
        gap.meters <= BUNCH_DISTANCE_METERS ||
        (hasLargeGap && gap.minutes <= BUNCH_GAP_MINUTES)
      ) {
        bunchedVehicles.add(gap.index);
        bunchedVehicles.add(gap.index + 1);
      }
    }
  }

  const bunchedCount = bunchedVehicles.size;
  let summary: string;
  if (bunched) {
    summary = hasLargeGap
      ? `${bunchedCount} ônibus circulando juntos — maior intervalo ~${largestGapMinutes} min`
      : `${bunchedCount} ônibus circulando em comboio no mesmo trecho`;
  } else {
    const displayAvg = Math.max(1, averageIntervalMinutes);
    summary = `Intervalo atual ~${displayAvg} min entre ônibus`;
  }

  return {
    vehicleCount: buses.length,
    bunched,
    bunchedCount,
    averageIntervalMinutes,
    largestGapMinutes,
    summary,
  };
}

type HeadwayArrival = Pick<Arrival, "minutes"> & { arrivalAt?: string };

/**
 * Analyzes headway for a sequence of arrivals of a single line at a stop,
 * detecting bunching (arrivals <= 2 min apart paired with a gap >= 12 min).
 */
export function analyzeArrivalsHeadway(
  arrivals: readonly HeadwayArrival[],
): HeadwayAnalysis | null {
  if (arrivals.length < 2) return null;

  const parsedTimes = arrivals.map((a) =>
    typeof a.arrivalAt === "string" ? Date.parse(a.arrivalAt) : Number.NaN,
  );
  const allHaveValidTimestamps = parsedTimes.every((ts) => Number.isFinite(ts));

  let sortedMinutes: number[];
  if (allHaveValidTimestamps) {
    const sortedTs = [...parsedTimes].sort((a, b) => a - b);
    const base = sortedTs[0];
    sortedMinutes = sortedTs.map((ts) => (ts - base) / 60_000);
  } else {
    sortedMinutes = arrivals
      .map((a) => a.minutes)
      .filter((m) => Number.isFinite(m))
      .sort((a, b) => a - b);
  }

  if (sortedMinutes.length < 2) return null;

  const gaps: { index: number; minutes: number }[] = [];
  for (let i = 0; i < sortedMinutes.length - 1; i++) {
    const minutes = Math.max(0, Math.round(sortedMinutes[i + 1] - sortedMinutes[i]));
    gaps.push({ index: i, minutes });
  }

  const totalMinutes = gaps.reduce((sum, gap) => sum + gap.minutes, 0);
  const averageIntervalMinutes = Math.round(totalMinutes / gaps.length);
  const largestGapMinutes = Math.max(...gaps.map((g) => g.minutes));

  const hasClosePair = gaps.some((g) => g.minutes <= ARRIVAL_BUNCH_MINUTES);
  const hasLargeGap = gaps.some((g) => g.minutes >= ARRIVAL_LARGE_GAP_MINUTES);
  const bunched = hasClosePair && hasLargeGap;

  const bunchedIndices = new Set<number>();
  if (bunched) {
    for (const gap of gaps) {
      if (gap.minutes <= ARRIVAL_BUNCH_MINUTES) {
        bunchedIndices.add(gap.index);
        bunchedIndices.add(gap.index + 1);
      }
    }
  }

  const bunchedCount = bunchedIndices.size;
  const summary = bunched
    ? `Comboio previsto: ${bunchedCount} chegadas juntas e intervalo de até ~${largestGapMinutes} min`
    : `Intervalo previsto ~${Math.max(1, averageIntervalMinutes)} min entre chegadas`;

  return {
    vehicleCount: sortedMinutes.length,
    bunched,
    bunchedCount,
    averageIntervalMinutes,
    largestGapMinutes,
    summary,
  };
}
