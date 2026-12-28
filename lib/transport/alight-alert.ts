// Pure GO Mode alight-alert stage evaluation and monotonic transition guard (zero spam).
import { distanceMeters, snapToRoute, type LngLat } from "../geo/route-geometry.ts";
import { stopsAhead, type Ride, type RideStop } from "./rides.ts";

export type AlightStage = "idle" | "tracking" | "approaching" | "next" | "lost" | "arrived";
export type TriggeredAlightStage = "none" | "approaching" | "next" | "lost" | "arrived";

export interface AlightEvaluation {
  stage: AlightStage;
  stopsRemaining: number | null;
  message: string | null;
}

export type AlightRideInput = Ride & {
  routeStops?: RideStop[];
  routeCoordinates?: [number, number][];
};

export interface AlightRouteContext {
  stops?: RideStop[];
  coordinates?: [number, number][];
  /** The phone's clock: without a connection the forecast still counts down. */
  now?: number;
  /** Whoever opened the link of someone else's ride is not on the bus. */
  follower?: boolean;
}

const ARRIVED_METERS = 80;
const NEXT_STOP_METERS = 250;
const APPROACHING_METERS = 600;
// The bus is ahead of its last known position, which comes 1 to 3 minutes late, so the time left counts too.
const NEXT_STOP_MS = 90_000;
const APPROACHING_MS = 180_000;

const STAGE_RANK: Record<TriggeredAlightStage | AlightStage, number> = {
  none: 0,
  idle: 0,
  tracking: 0,
  approaching: 1,
  next: 2,
  // Who was already told to get ready does not need to hear that the bus is gone.
  lost: 2,
  arrived: 3,
};

function computeStopsRemaining(
  ride: AlightRideInput,
  remainingMetersValue: number | null,
  context?: AlightRouteContext,
): number | null {
  const alightStop = ride.alightStop;
  const position = ride.position;
  if (!alightStop || !position || ride.offRoute) return null;

  const stops = context?.stops ?? ride.routeStops;
  if (!stops || stops.length === 0) return null;

  const busPoint: LngLat = [position.lng, position.lat];
  const rawCoordinates = context?.coordinates ?? ride.routeCoordinates;

  if (rawCoordinates && rawCoordinates.length >= 2) {
    const line: LngLat[] = rawCoordinates.map(([lat, lng]) => [lng, lat]);
    const snapped = snapToRoute(line, busPoint, { maxMeters: 100 });
    if (snapped) {
      const ahead = stopsAhead(line, stops, busPoint);
      const alightIdx = ahead.findIndex((stop) => stop.stopId === alightStop.stopId);
      if (alightIdx >= 0) {
        return alightIdx + 1;
      }
      if (remainingMetersValue !== null && remainingMetersValue <= ARRIVED_METERS) {
        return 0;
      }
      return null;
    }
  }

  // Fallback when stop list is available without route geometry: estimate from nearest stop index.
  let nearestIndex = -1;
  let nearestDistance = Infinity;
  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i];
    const dist = distanceMeters(busPoint, [stop.lng, stop.lat]);
    if (dist < nearestDistance) {
      nearestDistance = dist;
      nearestIndex = i;
    }
  }

  if (nearestIndex < 0) return null;

  const alightIndex = stops.findIndex(
    (stop, index) => index >= nearestIndex && stop.stopId === alightStop.stopId,
  );
  if (alightIndex < 0) return null;

  const stopDiff = alightIndex - nearestIndex;
  if (stopDiff === 0) {
    const directDist =
      remainingMetersValue ?? distanceMeters(busPoint, [alightStop.lng, alightStop.lat]);
    return directDist <= ARRIVED_METERS ? 0 : 1;
  }
  return stopDiff;
}

export function evaluateAlightStage(
  ride: AlightRideInput | null | undefined,
  remainingMetersValue: number | null = ride?.remainingMeters ?? null,
  context?: AlightRouteContext,
): AlightEvaluation {
  if (!ride?.alightStop) return { stage: "idle", stopsRemaining: null, message: null };

  const stopName = ride.alightStop.name;
  const arrived: AlightEvaluation = {
    stage: "arrived",
    stopsRemaining: 0,
    message: context?.follower ? `O ônibus chegou em ${stopName}` : `Você chegou em ${stopName}`,
  };
  if (ride.status !== "active") {
    // Positions come far apart, so the server often ends the ride before the last stages were seen here.
    if (ride.endedReason === "arrived") return arrived;
    if (!ride.endedReason || ride.endedReason === "owner") return { stage: "idle", stopsRemaining: null, message: null };
    return {
      stage: "lost",
      stopsRemaining: null,
      message: `Não estamos mais seguindo o ônibus e o aviso parou.${context?.follower ? "" : ` Fique de olho para descer em ${stopName}.`}`,
    };
  }

  const remaining =
    remainingMetersValue !== null &&
    Number.isFinite(remainingMetersValue) &&
    remainingMetersValue >= 0
      ? remainingMetersValue
      : null;

  const stopsRemaining = computeStopsRemaining(ride, remaining, context);
  const timeLeft = ride.arrivalAt
    ? Date.parse(ride.arrivalAt) - Math.max(Date.parse(ride.updatedAt), context?.now ?? 0)
    : NaN;

  if (remaining !== null && remaining <= ARRIVED_METERS) {
    return arrived;
  }

  if (
    (stopsRemaining !== null && stopsRemaining <= 1) ||
    (remaining !== null && remaining <= NEXT_STOP_METERS) ||
    timeLeft <= NEXT_STOP_MS
  ) {
    return {
      stage: "next",
      stopsRemaining,
      message: context?.follower
        ? `O ônibus está chegando em ${stopName}.`
        : `Sua parada está chegando! Prepare-se para descer em ${stopName}.`,
    };
  }

  if (
    (stopsRemaining !== null && stopsRemaining <= 2) ||
    (remaining !== null && remaining <= APPROACHING_METERS) ||
    timeLeft <= APPROACHING_MS
  ) {
    return {
      stage: "approaching",
      stopsRemaining,
      message:
        stopsRemaining === null
          ? `Aproximando-se de ${stopName}.`
          : `Aproximando-se: faltam cerca de ${stopsRemaining} paradas para ${stopName}.`,
    };
  }

  return {
    stage: "tracking",
    stopsRemaining,
    message: null,
  };
}

/**
 * Only fires on strict forward progression: none -> approaching -> next or lost -> arrived.
 * Never repeats the same stage or regresses when GPS jitters.
 */
export function shouldTriggerAlightAlert(
  previousTriggeredStage: TriggeredAlightStage,
  nextStage: AlightStage,
): boolean {
  const nextRank = STAGE_RANK[nextStage];
  if (nextRank === 0) return false;
  return nextRank > STAGE_RANK[previousTriggeredStage];
}
