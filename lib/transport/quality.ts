import type { BusRouteDetailsResponse, BusVehicle } from "./types";

// The same limits as the API: the operator itself publishes each position 1 to 3 minutes late.
const FRESH_POSITION_MS = 120_000;
export const EXPIRED_POSITION_MS = 300_000;

export type PositionQuality = "fresh" | "stale" | "expired" | "unknown";

export interface CachedRouteEntry {
  data: BusRouteDetailsResponse;
  expiresAt: number;
}

export function positionQuality<T extends Pick<BusVehicle, "observedAt">>(
  vehicle: T,
  now = Date.now()
): PositionQuality {
  const observed = vehicle.observedAt ? Date.parse(vehicle.observedAt) : NaN;
  if (!Number.isFinite(observed) || observed > now + 60000) return "unknown";
  const age = Math.max(0, now - observed);
  return age <= FRESH_POSITION_MS ? "fresh" : age <= EXPIRED_POSITION_MS ? "stale" : "expired";
}

export function positionAgeLabel<T extends Pick<BusVehicle, "observedAt">>(
  vehicle: T,
  now = Date.now()
): string {
  if (positionQuality(vehicle, now) === "unknown") {
    return "Horário da posição não confirmado";
  }
  const seconds = Math.max(
    0,
    Math.floor((now - Date.parse(vehicle.observedAt!)) / 1000)
  );
  return seconds < 60
    ? `Posição recebida há ${seconds}s`
    : `Posição recebida há ${Math.floor(seconds / 60)} min`;
}

/** Null when the operator does not say. */
export function wheelchairLabel(accessible: boolean | null | undefined): string | null {
  return accessible === true ? "Acessível para cadeirantes" : accessible === false ? "Sem acessibilidade" : null;
}

export function isUsableRouteDetails(
  data: unknown
): data is BusRouteDetailsResponse {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const candidate = data as {
    route?: { routeId?: unknown };
    trips?: unknown;
    directions?: unknown;
  };
  return (
    typeof candidate.route?.routeId === "number" &&
    Number.isSafeInteger(candidate.route.routeId) &&
    Array.isArray(candidate.trips) &&
    Array.isArray(candidate.directions) &&
    (candidate.directions.length === 0 || candidate.directions.some((direction) => direction?.tripDetails))
  );
}

export function isUsableRouteCache(
  entry: unknown,
  now = Date.now()
): entry is CachedRouteEntry {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const cached = entry as { expiresAt?: unknown; data?: unknown };
  return (
    typeof cached.expiresAt === "number" &&
    Number.isFinite(cached.expiresAt) &&
    cached.expiresAt > now &&
    isUsableRouteDetails(cached.data) &&
    // The provider sometimes fails for one direction: show the other, but do not keep the gap for days.
    cached.data.directions.every((direction) => direction?.tripDetails)
  );
}
