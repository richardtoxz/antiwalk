import { fetchJson } from "./http.ts";

export type ReliabilityDayType = "weekday" | "saturday" | "sunday";

export interface RouteReliability {
  routeId?: number;
  tripId?: string | number | null;
  hour: number;
  dayType: ReliabilityDayType;
  observedDays: number;
  delaySamples: number;
  meanDelaySeconds: number | null;
  headwaySamples: number;
  meanHeadwaySeconds: number | null;
  windowDays: number;
}

export type ReliabilityTone = "ontime" | "delayed" | "early" | "neutral";

export interface FormattedReliability {
  summary: string;
  basis: string | null;
  tone: ReliabilityTone;
}

const VALID_DAY_TYPES = new Set<ReliabilityDayType>([
  "weekday",
  "saturday",
  "sunday",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseNonNegativeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function parseFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseRouteReliability(raw: unknown): RouteReliability | null {
  if (!isPlainObject(raw)) return null;

  const hour = parseNonNegativeInt(raw.hour);
  if (hour === null || hour > 23) return null;

  if (
    typeof raw.dayType !== "string" ||
    !VALID_DAY_TYPES.has(raw.dayType as ReliabilityDayType)
  ) {
    return null;
  }

  const observedDays = parseNonNegativeInt(raw.observedDays) ?? 0;
  const delaySamples = parseNonNegativeInt(raw.delaySamples) ?? 0;
  const headwaySamples = parseNonNegativeInt(raw.headwaySamples) ?? 0;
  const windowDays = parseNonNegativeInt(raw.windowDays) ?? 28;

  const meanDelaySeconds = parseFiniteNumberOrNull(raw.meanDelaySeconds);
  const rawHeadway = parseFiniteNumberOrNull(raw.meanHeadwaySeconds);
  const meanHeadwaySeconds =
    rawHeadway !== null && rawHeadway > 0 ? rawHeadway : null;

  const routeId =
    typeof raw.routeId === "number" &&
    Number.isSafeInteger(raw.routeId) &&
    raw.routeId > 0
      ? raw.routeId
      : undefined;

  const tripId =
    typeof raw.tripId === "string" || typeof raw.tripId === "number"
      ? raw.tripId
      : raw.tripId === null
        ? null
        : undefined;

  return {
    ...(routeId !== undefined ? { routeId } : {}),
    ...(tripId !== undefined ? { tripId } : {}),
    hour,
    dayType: raw.dayType as ReliabilityDayType,
    observedDays,
    delaySamples,
    meanDelaySeconds,
    headwaySamples,
    meanHeadwaySeconds,
    windowDays,
  };
}

function normalizeTripId(
  tripId: string | number | null | undefined,
): string | null {
  if (typeof tripId === "number") {
    return Number.isSafeInteger(tripId) && tripId > 0 ? String(tripId) : null;
  }
  if (typeof tripId === "string") {
    const trimmed = tripId.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export async function getRouteReliability(
  routeId: number,
  tripId?: string | number | null,
  signal?: AbortSignal,
): Promise<RouteReliability | null> {
  if (!Number.isSafeInteger(routeId) || routeId <= 0) {
    throw new RangeError("Invalid routeId for route reliability");
  }

  const validTripId = normalizeTripId(tripId);
  const path = validTripId
    ? `/routes/${routeId}/reliability?tripId=${encodeURIComponent(validTripId)}`
    : `/routes/${routeId}/reliability`;

  const raw = await fetchJson<unknown>(path, { signal, timeoutMs: 15_000 });
  return parseRouteReliability(raw);
}

/**
 * Formats typical route delay & headway into one concise Portuguese line plus a discreet
 * sample-days basis. Returns `null` when both `meanDelaySeconds` and `meanHeadwaySeconds` are null.
 */
export function formatRouteReliability(
  data: RouteReliability | null | undefined,
): FormattedReliability | null {
  if (!data) return null;

  const delay =
    typeof data.meanDelaySeconds === "number" &&
    Number.isFinite(data.meanDelaySeconds)
      ? data.meanDelaySeconds
      : null;
  const headway =
    typeof data.meanHeadwaySeconds === "number" &&
    Number.isFinite(data.meanHeadwaySeconds) &&
    data.meanHeadwaySeconds > 0
      ? data.meanHeadwaySeconds
      : null;

  if (delay === null && headway === null) {
    return null;
  }

  let delayPart: string | null = null;
  let tone: ReliabilityTone = "neutral";

  if (delay !== null) {
    if (Math.abs(delay) < 60) {
      delayPart = "costuma ser pontual";
      tone = "ontime";
    } else if (delay > 0) {
      const minutes = Math.max(1, Math.round(delay / 60));
      delayPart = `costuma atrasar ${minutes} min`;
      tone = "delayed";
    } else {
      const minutes = Math.max(1, Math.round(Math.abs(delay) / 60));
      delayPart = `costuma adiantar ${minutes} min`;
      tone = "early";
    }
  }

  let headwayPart: string | null = null;
  if (headway !== null) {
    const minutes = Math.max(1, Math.round(headway / 60));
    headwayPart = `passa a cada ${minutes} min`;
  }

  const summary =
    delayPart && headwayPart
      ? `Neste horário ${delayPart} · ${headwayPart}`
      : delayPart
        ? `Neste horário ${delayPart}`
        : `Neste horário ${headwayPart}`;

  const days =
    Number.isFinite(data.observedDays) && data.observedDays > 0
      ? Math.floor(data.observedDays)
      : 0;
  const basis =
    days === 1 ? "com base em 1 dia" : days > 1 ? `com base em ${days} dias` : null;

  return { summary, basis, tone };
}
