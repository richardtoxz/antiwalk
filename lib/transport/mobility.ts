import type * as GeoJSON from "geojson";
import { getOrSetCache } from "./cache.ts";
import { fetchJson } from "./http.ts";
import type { NetworkCoverage } from "./journeys.ts";

const ONE_HOUR = 60 * 60 * 1000;
const STATIC_LAYER_TTL_MS = 24 * ONE_HOUR;

export interface ProximityQueryOptions {
  lat?: number;
  lng?: number;
  radius?: number;
  limit?: number;
}

export interface BikeStation {
  stationId: string;
  id: string;
  kind: "bike";
  name: string;
  shortName: string | null;
  address: string;
  lat: number;
  lng: number;
  capacity: number | null;
  isChargingStation: boolean;
  rentalMethods: string[];
  bikesAvailable: number;
  electricBikesAvailable: number;
  mechanicalBikesAvailable: number;
  docksAvailable: number;
  isInstalled: boolean;
  isRenting: boolean;
  isReturning: boolean;
  lastReported: string | null;
  distanceMeters?: number;
}

export interface BikeStationsResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  stations: BikeStation[];
}

export interface BikeStationsQueryOptions extends ProximityQueryOptions {
  availableOnly?: boolean;
  docksOnly?: boolean;
  electricOnly?: boolean;
}

export interface BikeRack {
  id: string;
  kind: "rack";
  sequencial: number | null;
  code: string | null;
  name: string;
  lat: number;
  lng: number;
  distanceMeters?: number;
}

export interface BikeRacksResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  racks: BikeRack[];
}

export interface BikeLaneProperties {
  id: string;
  name: string;
  typology: string | null;
  roadType: string | null;
  region: string | null;
  lengthKm: number | null;
}

export type BikeLaneFeature = GeoJSON.Feature<
  GeoJSON.LineString | GeoJSON.MultiLineString,
  BikeLaneProperties
>;

export interface BikeLanesResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  type: "FeatureCollection";
  features: BikeLaneFeature[];
}

export interface SbaPoint {
  id: string;
  kind: "sba";
  sequencial: number | null;
  name: string;
  sellsCard: boolean;
  issuesCard: boolean;
  lat: number;
  lng: number;
  distanceMeters?: number;
}

export interface SbaPointsResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  points: SbaPoint[];
}

export interface SbaPointsQueryOptions extends ProximityQueryOptions {
  issuanceOnly?: boolean;
}

export interface TransitTerminal {
  id: string;
  kind: "terminal";
  sequencial: number | null;
  code: string | null;
  stationType: "R" | "B" | "M" | null;
  typeLabel: string;
  name: string;
  lat: number;
  lng: number;
  distanceMeters?: number;
}

export interface TransitTerminalsResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  terminals: TransitTerminal[];
}

export interface TransitTerminalsQueryOptions extends ProximityQueryOptions {
  includeMetro?: boolean;
}

export interface IntegrationArea {
  id: string;
  kind: "integration_area";
  sequencial: number | null;
  modal: string | null;
  name: string;
  lat: number;
  lng: number;
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

export interface IntegrationAreasResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  areas: IntegrationArea[];
}

export type PoiCategory = "health" | "park" | "market" | "culture" | "school";

export interface PublicPoi {
  id: string;
  kind: "poi";
  category: string;
  categoryLabel: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  distanceMeters?: number;
}

export interface PublicPoisResponse {
  provider: string;
  updatedAt: string | null;
  total: number;
  pois: PublicPoi[];
}

export interface PublicPoisQueryOptions extends ProximityQueryOptions {
  category?: PoiCategory;
}

function hasProximityFilters(options?: ProximityQueryOptions): boolean {
  if (!options) return false;
  return (
    options.lat !== undefined ||
    options.lng !== undefined ||
    options.radius !== undefined ||
    options.limit !== undefined
  );
}

function appendProximityParams(
  query: URLSearchParams,
  options?: ProximityQueryOptions
): void {
  if (!options) return;

  if (options.lat !== undefined || options.lng !== undefined) {
    if (
      typeof options.lat !== "number" ||
      typeof options.lng !== "number" ||
      !Number.isFinite(options.lat) ||
      !Number.isFinite(options.lng)
    ) {
      throw new RangeError("Invalid coordinates for mobility query");
    }
    query.set("lat", options.lat.toFixed(5));
    query.set("lng", options.lng.toFixed(5));
  }

  if (
    options.radius !== undefined &&
    Number.isFinite(options.radius) &&
    options.radius > 0
  ) {
    query.set("radius", String(Math.round(options.radius)));
  }

  if (
    options.limit !== undefined &&
    Number.isFinite(options.limit) &&
    options.limit > 0
  ) {
    query.set("limit", String(Math.round(options.limit)));
  }
}

function withQuery(path: string, query: URLSearchParams): string {
  const serialized = query.toString();
  return serialized ? `${path}?${serialized}` : path;
}

function isObjectWithArrayField<T>(
  data: unknown,
  field: string
): data is T {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return Array.isArray((data as Record<string, unknown>)[field]);
}

/** Live Bike Brasília stations (never cached long-term). */
export async function getBikeStations(
  options?: BikeStationsQueryOptions,
  signal?: AbortSignal
): Promise<BikeStationsResponse> {
  const query = new URLSearchParams();
  if (options?.availableOnly) query.set("availableOnly", "1");
  if (options?.docksOnly) query.set("docksOnly", "1");
  if (options?.electricOnly) query.set("electricOnly", "1");
  appendProximityParams(query, options);

  return fetchJson<BikeStationsResponse>(withQuery("/bikes/stations", query), {
    signal,
    timeoutMs: 15000,
  });
}

/** Public DFTrans bike racks (long-cached when queried globally). */
export async function getBikeRacks(
  options?: ProximityQueryOptions,
  signal?: AbortSignal
): Promise<BikeRacksResponse> {
  const query = new URLSearchParams();
  appendProximityParams(query, options);
  const path = withQuery("/bikes/racks", query);

  if (hasProximityFilters(options)) {
    return fetchJson<BikeRacksResponse>(path, { signal, timeoutMs: 15000 });
  }

  return getOrSetCache<BikeRacksResponse>(
    "mobility:bike-racks:v1",
    STATIC_LAYER_TTL_MS,
    () => fetchJson<BikeRacksResponse>(path, { signal, timeoutMs: 20000 }),
    { validate: (d): d is BikeRacksResponse => isObjectWithArrayField(d, "racks") }
  );
}

/** DF cycling network from IDE-DF (long-cached when queried without bbox). */
export async function getBikeLanes(
  bbox?: readonly [number, number, number, number],
  signal?: AbortSignal
): Promise<BikeLanesResponse> {
  if (bbox !== undefined) {
    if (
      bbox.length !== 4 ||
      !bbox.every((coord) => typeof coord === "number" && Number.isFinite(coord))
    ) {
      throw new RangeError("Invalid bbox for bike lanes");
    }
    const query = new URLSearchParams({
      bbox: bbox.map((value) => value.toFixed(5)).join(","),
    });
    return fetchJson<BikeLanesResponse>(withQuery("/bikes/lanes", query), {
      signal,
      timeoutMs: 20000,
    });
  }

  return getOrSetCache<BikeLanesResponse>(
    "mobility:bike-lanes:v1",
    STATIC_LAYER_TTL_MS,
    () =>
      fetchJson<BikeLanesResponse>("/bikes/lanes", {
        signal,
        timeoutMs: 25000,
      }),
    {
      validate: (d): d is BikeLanesResponse =>
        isObjectWithArrayField(d, "features"),
    }
  );
}

/** Cartão Mobilidade (SBA) service posts (long-cached when queried globally). */
export async function getSbaPoints(
  options?: SbaPointsQueryOptions,
  signal?: AbortSignal
): Promise<SbaPointsResponse> {
  const query = new URLSearchParams();
  if (options?.issuanceOnly) query.set("issuanceOnly", "1");
  appendProximityParams(query, options);
  const path = withQuery("/services/sba", query);

  if (hasProximityFilters(options)) {
    return fetchJson<SbaPointsResponse>(path, { signal, timeoutMs: 15000 });
  }

  const cacheKey = options?.issuanceOnly
    ? "mobility:sba-points:issuance:v1"
    : "mobility:sba-points:all:v1";

  return getOrSetCache<SbaPointsResponse>(
    cacheKey,
    STATIC_LAYER_TTL_MS,
    () => fetchJson<SbaPointsResponse>(path, { signal, timeoutMs: 20000 }),
    { validate: (d): d is SbaPointsResponse => isObjectWithArrayField(d, "points") }
  );
}

/** Transit terminals and BRT stations (long-cached when queried globally). */
export async function getTransitTerminals(
  options?: TransitTerminalsQueryOptions,
  signal?: AbortSignal
): Promise<TransitTerminalsResponse> {
  const query = new URLSearchParams();
  if (options?.includeMetro !== undefined) {
    query.set("includeMetro", options.includeMetro ? "1" : "0");
  }
  appendProximityParams(query, options);
  const path = withQuery("/transit/terminals", query);

  if (hasProximityFilters(options)) {
    return fetchJson<TransitTerminalsResponse>(path, {
      signal,
      timeoutMs: 15000,
    });
  }

  const cacheKey =
    options?.includeMetro === true
      ? "mobility:terminals:with-metro:v1"
      : options?.includeMetro === false
        ? "mobility:terminals:no-metro:v1"
        : "mobility:terminals:default:v1";

  return getOrSetCache<TransitTerminalsResponse>(
    cacheKey,
    STATIC_LAYER_TTL_MS,
    () => fetchJson<TransitTerminalsResponse>(path, { signal, timeoutMs: 20000 }),
    {
      validate: (d): d is TransitTerminalsResponse =>
        isObjectWithArrayField(d, "terminals"),
    }
  );
}

/** DF integration area polygons (long-cached). */
export async function getIntegrationAreas(
  signal?: AbortSignal
): Promise<IntegrationAreasResponse> {
  return getOrSetCache<IntegrationAreasResponse>(
    "mobility:integration-areas:v1",
    STATIC_LAYER_TTL_MS,
    () =>
      fetchJson<IntegrationAreasResponse>("/transit/integration-areas", {
        signal,
        timeoutMs: 20000,
      }),
    {
      validate: (d): d is IntegrationAreasResponse =>
        isObjectWithArrayField(d, "areas"),
    }
  );
}

/** Public DF points of interest (health, parks, markets, culture, schools). */
export async function getPublicPois(
  options?: PublicPoisQueryOptions,
  signal?: AbortSignal
): Promise<PublicPoisResponse> {
  const query = new URLSearchParams();
  if (options?.category) query.set("category", options.category);
  appendProximityParams(query, options);

  return fetchJson<PublicPoisResponse>(withQuery("/places/pois", query), {
    signal,
    timeoutMs: 15000,
  });
}

/** Real-time indexing coverage of the bus/journey routing database. */
export async function getJourneyNetworkStatus(
  signal?: AbortSignal
): Promise<NetworkCoverage> {
  return fetchJson<NetworkCoverage>("/journeys/status", {
    signal,
    timeoutMs: 12000,
  });
}
