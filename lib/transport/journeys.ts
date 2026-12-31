import { fetchJson, HttpError, NETWORK_ERROR_STATUS } from "./http.ts";

/** Name of a place taken from the GPS of the device. */
export const CURRENT_LOCATION = "Minha localização";

export interface Place {
  id?: string;
  name: string;
  lat: number;
  lng: number;
  kind?: "bus" | "metro" | "bike" | "address" | "terminal" | "poi" | (string & {});
  stationCode?: string;
  stationId?: string;
  /** A single stop: not set for a whole terminal, which has many. */
  stopId?: number;
  bikesAvailable?: number;
  docksAvailable?: number;
  lastReported?: string;
  provider?: "geoapify";
  typeLabel?: string;
  categoryLabel?: string;
  address?: string | null;
}

export function placeKindLabel(
  place: Pick<Place, "kind" | "typeLabel" | "categoryLabel">
): string {
  switch (place.kind) {
    case "metro":
      return "Estação de metrô";
    case "bus":
      return "Parada de ônibus";
    case "bike":
      return "Estação Bike Brasília";
    case "terminal":
      return place.typeLabel && place.typeLabel !== "Terminal"
        ? `Terminal ${place.typeLabel}`
        : "Terminal";
    case "poi":
      return place.categoryLabel || "Local público";
    case "address":
    default:
      return "Endereço";
  }
}

export interface NetworkCoverage {
  state: string;
  indexed: number;
  total: number;
  failed: number;
  stale: boolean;
}

export interface LocationServicesResponse {
  addresses: boolean;
  walking: boolean;
  temporalPlanning?: boolean;
}

export interface JourneyPageCursor {
  direction: "earlier" | "later";
  departureAt: string;
  arriveBy?: string;
}

export interface JourneyFareArea {
  id: string;
  name: string;
  modal?: string | null;
}

export interface JourneyFareTransfer {
  integrated: boolean;
  area: JourneyFareArea | null;
}

export interface JourneyFareDetails {
  currency: "BRL" | (string & {});
  payment: "mobilidade" | (string & {});
  estimated: boolean;
  fullFare: number | null;
  savings: number | null;
  freeBoardings: number;
  integrated: boolean;
  transfers: JourneyFareTransfer[];
  bikeRentalExcluded: boolean;
}

export interface JourneyLeg {
  mode: "walk" | "bus" | "metro" | "bike";
  line?: string;
  routeId?: number | string;
  tripId?: number | string;
  directionId?: number;
  from: Place;
  /** A metro ride can end past the stations where its train is predicted. */
  to: Place & { estimated?: boolean };
  departureAt: string;
  arrivalAt: string;
  /** When its bus leaves the first stop by the timetable. On a loop, one trip has many buses and this tells them apart. */
  startsAt?: string;
  source: "scheduled" | "realtime" | "estimated";
  headsign?: string;
  distanceMeters?: number;
  waitMinutes?: number;
  tightConnection?: boolean;
  path: [number, number][];
  walkingRoute?: "geoapify" | "approximate";
  steps?: { instruction: string; distanceMeters: number }[];
  provider?: string;
  bikeRoute?: "approximate" | (string & {});
  fare?: number | null;
  wheelchairAccessible?: boolean | null;
  /** When the line of a bus leg passes again between the same stops; null when it does not for a day. */
  nextDepartureAt?: string | null;
  /** Other lines that make a bus leg from the same stop, passing soon after its bus. */
  otherLines?: { line: string; tripId?: number; departureAt: string }[];
}

export interface JourneyOption {
  id: string;
  departureAt?: string;
  durationMinutes: number;
  arrivalAt: string;
  transfers: number;
  walkMeters: number;
  bikeMeters?: number;
  baseFare: number | null;
  fareDetails?: JourneyFareDetails;
  tightConnection: boolean;
  legs: JourneyLeg[];
}

export interface JourneyPagination {
  earlier: JourneyPageCursor | null;
  later: JourneyPageCursor | null;
}

export interface JourneyResponse {
  options: JourneyOption[];
  /** What to change in a search with no options: walk more, or leave with the next journey. */
  hint?: { departureAt?: string } | null;
  /** Why there are no options, when the server knows. */
  emptyReason?: "no_origin_stop" | "no_destination_stop" | "no_trip" | "schedule_unavailable" | (string & {});
  coverage: NetworkCoverage;
  notices: string[];
  metroAvailable: boolean;
  metroSource?: "realtime" | "estimated" | "unavailable";
  bikeStatus?: "not_requested" | "disabled" | "available" | "unavailable" | (string & {});
  areaStatus?: "not_requested" | "disabled" | "available" | "unavailable" | (string & {});
  calculatedAt: string;
  departureAt: string | null;
  arriveBy?: string | null;
  pagination?: JourneyPagination;
  walkingStatus?:
    | "disabled"
    | "available"
    | "routed"
    | "partial"
    | "limited"
    | "unavailable"
    | "approximate";
}

export interface GetJourneysOptions {
  departureAt?: string;
  arriveBy?: string;
  page?: JourneyPageCursor;
  includeBike?: boolean;
}

export interface Arrival {
  line: string;
  routeId: number;
  tripId: number;
  headsign: string;
  source: "realtime" | "scheduled";
  arrivalAt: string;
  startsAt?: string;
  minutes: number;
  vehicleId?: string | number;
  observedAt?: string;
  wheelchairAccessible?: boolean | null;
}

export interface ArrivalsResponse {
  arrivals: Arrival[];
  /** The next bus of the stop within a day, when none comes in the next two hours. */
  next?: Arrival | null;
  realtimeStatus: string;
  notice: string;
  calculatedAt: string;
}

export function getPlaces(q: string, signal?: AbortSignal) {
  return fetchJson<{
    places: Place[];
    coverage: NetworkCoverage;
    addressSearch?: {
      status: "disabled" | "idle" | "available" | "limited" | "unavailable";
    };
  }>(`/journeys/places?q=${encodeURIComponent(q)}`, { signal });
}

export function getLocationServices(signal?: AbortSignal) {
  return fetchJson<LocationServicesResponse>("/journeys/location-services", {
    signal,
  });
}

export function getArrivals(
  stopId: number,
  routeId: number,
  signal?: AbortSignal
) {
  return fetchJson<ArrivalsResponse>(
    `/routes/${routeId}/arrivals?stopId=${stopId}`,
    { signal, timeoutMs: 20000 }
  );
}

/** Arrivals of one trip at one of its stops. */
export function getTripArrivals(
  routeId: string,
  tripId: string,
  stopId: number,
  signal?: AbortSignal,
) {
  return fetchJson<ArrivalsResponse>(
    `/routes/${encodeURIComponent(routeId)}/arrivals?stopId=${stopId}&tripId=${encodeURIComponent(tripId)}`,
    { signal, timeoutMs: 20000 },
  );
}

function normalizeIsoTimestamp(value?: string): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

function normalizePageCursor(
  page?: JourneyPageCursor
): JourneyPageCursor | undefined {
  if (!page) return undefined;
  if (page.direction !== "earlier" && page.direction !== "later") {
    return undefined;
  }
  const departureAt = normalizeIsoTimestamp(page.departureAt);
  if (!departureAt) return undefined;
  if (page.arriveBy !== undefined) {
    const arriveBy = normalizeIsoTimestamp(page.arriveBy);
    if (!arriveBy) return undefined;
    return { direction: page.direction, departureAt, arriveBy };
  }
  return { direction: page.direction, departureAt };
}

/** Why a search failed. The server explains what it refuses, and nothing here is repeated by itself. */
export function journeyErrorMessage(error: unknown): string {
  if (error instanceof HttpError) {
    const reason = (error.details as { error?: unknown } | null)?.error;
    if (typeof reason === "string") return reason;
    if (error.status === NETWORK_ERROR_STATUS) return "Sem conexão com o servidor. Confira sua internet.";
    if (error.status === 408) return "A busca demorou demais.";
  }
  return "Não foi possível calcular a viagem agora.";
}

/** A page while it can still be asked for: nothing is left before now, and the server refuses a time gone by. */
export function pageFrom(page: JourneyPageCursor | null | undefined, now: number): JourneyPageCursor | null {
  if (!page || Date.parse(page.departureAt) >= now) return page ?? null;
  return page.direction === "later" ? { ...page, departureAt: new Date(now).toISOString() } : null;
}

export function getJourneys(
  origin: Place,
  destination: Place,
  signal?: AbortSignal,
  turnstileToken?: string,
  departureAt?: string,
  options?: GetJourneysOptions
) {
  const validPage = normalizePageCursor(options?.page);
  const validArriveBy = validPage
    ? undefined
    : normalizeIsoTimestamp(options?.arriveBy);
  const validDepartureAt =
    validPage || validArriveBy
      ? undefined
      : normalizeIsoTimestamp(departureAt ?? options?.departureAt);
  const includeBike = options?.includeBike === true;

  return fetchJson<JourneyResponse>("/journeys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      origin,
      destination,
      ...(validPage ? { page: validPage } : {}),
      ...(validArriveBy ? { arriveBy: validArriveBy } : {}),
      ...(validDepartureAt ? { departureAt: validDepartureAt } : {}),
      ...(includeBike ? { includeBike: true } : {}),
      ...(turnstileToken ? { "cf-turnstile-response": turnstileToken } : {}),
    }),
    signal,
    timeoutMs: 45000,
  });
}

const localTimeFormatter = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

export function localTime(timestamp: string): string {
  const parsed = Date.parse(timestamp);
  if (!Number.isFinite(parsed)) return "--:--";
  return localTimeFormatter.format(parsed);
}

/** A time with its day when it is not today, in Brasília: "amanhã às 04:27". */
export function timeWithDay(timestamp: string, nowMs: number): string {
  // Brasília has been at UTC-3 all year since 2019.
  if (!Number.isFinite(Date.parse(timestamp))) return "às --:--";
  const local = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString();
  const moment = local(Date.parse(timestamp));
  const date = moment.slice(0, 10);
  const day =
    date === local(nowMs).slice(0, 10)
      ? ""
      : date === local(nowMs + 86_400_000).slice(0, 10)
        ? "amanhã "
        : `${date.slice(8)}/${date.slice(5, 7)} `;
  return `${day}às ${moment.slice(11, 16)}`;
}

/** A time by itself, with its day only when that is still to come: "04:27" or "amanhã às 04:27". */
export const clockWithDay = (timestamp: string, nowMs: number) =>
  timeWithDay(timestamp, Math.min(nowMs, Date.parse(timestamp))).replace(/^às /, "");
