import { distanceMeters } from "../geo/route-geometry.ts";
import { fetchJson } from "./http.ts";
import type { NetworkCoverage } from "./journeys.ts";
import { METRO_STATIONS } from "./metro-catalog.ts";

export type NearbyKind =
  | "bus"
  | "metro"
  | "bike"
  | "rack"
  | "sba"
  | "terminal"
  | "poi"
  | "all";

export interface NearbyProviders {
  bus?: string;
  metro?: string;
  bikes?: string;
  dftransExtras?: string;
  idedf?: string;
}

export interface NearbyPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: NearbyKind | (string & {});
  stopId?: number;
  stationCode?: string;
  distanceMeters: number;
  lines?: string[];
  // Bike Brasília fields
  stationId?: string;
  bikesAvailable?: number;
  electricBikesAvailable?: number;
  mechanicalBikesAvailable?: number;
  docksAvailable?: number;
  capacity?: number | null;
  isChargingStation?: boolean;
  isRenting?: boolean;
  isReturning?: boolean;
  // SBA fields
  sellsCard?: boolean;
  issuesCard?: boolean;
  // Terminal fields
  stationType?: "R" | "B" | "M" | null;
  typeLabel?: string;
  code?: string | null;
  // POI / general fields
  category?: string;
  categoryLabel?: string;
  address?: string | null;
}

export interface NearbyPlacesOptions {
  radius?: number;
  limit?: number;
  kinds?: readonly NearbyKind[];
}

export interface NearbyPlacesResponse {
  places: NearbyPlace[];
  coverage?: NetworkCoverage;
  providers?: NearbyProviders;
}

const DEFAULT_KINDS: readonly NearbyKind[] = ["bus", "metro"];
const DEFAULT_RADIUS = 700;
const DEFAULT_LIMIT = 8;

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === "object" &&
    value !== null &&
    "aborted" in value &&
    typeof (value as AbortSignal).aborted === "boolean"
  );
}

/** Places (transit stops, metro stations, bikes, SBA, terminals, POIs) around a point, closest first. */
export function getNearbyPlaces(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<NearbyPlacesResponse>;
export function getNearbyPlaces(
  lat: number,
  lng: number,
  options?: NearbyPlacesOptions,
  signal?: AbortSignal
): Promise<NearbyPlacesResponse>;
export function getNearbyPlaces(
  lat: number,
  lng: number,
  optionsOrSignal?: NearbyPlacesOptions | AbortSignal,
  maybeSignal?: AbortSignal
): Promise<NearbyPlacesResponse> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return Promise.reject(
      new RangeError("Invalid coordinates for nearby places")
    );
  }

  const options = isAbortSignal(optionsOrSignal) ? undefined : optionsOrSignal;
  const signal = isAbortSignal(optionsOrSignal) ? optionsOrSignal : maybeSignal;

  const radius =
    options?.radius !== undefined &&
    Number.isFinite(options.radius) &&
    options.radius > 0
      ? Math.round(options.radius)
      : DEFAULT_RADIUS;

  const limit =
    options?.limit !== undefined &&
    Number.isFinite(options.limit) &&
    options.limit > 0
      ? Math.round(options.limit)
      : DEFAULT_LIMIT;

  const normalizedKinds =
    options?.kinds && options.kinds.length > 0
      ? [...new Set(options.kinds.map((k) => k.trim()).filter(Boolean))]
      : [...DEFAULT_KINDS];

  const kindsParam =
    normalizedKinds.length > 0
      ? normalizedKinds.join(",")
      : DEFAULT_KINDS.join(",");

  const query = new URLSearchParams({
    lat: lat.toFixed(5),
    lng: lng.toFixed(5),
    radius: String(radius),
    limit: String(limit),
    kinds: kindsParam,
  });

  return fetchJson<NearbyPlacesResponse>(`/places/nearby?${query}`, {
    signal,
  });
}

/** Open metro stations around a point, closest first. The server cuts its list at the closest places, and a bus terminal has dozens of stops. */
export function nearbyStations(lat: number, lng: number, radius: number): NearbyPlace[] {
  return METRO_STATIONS.filter((station) => Object.keys(station.platforms).length > 0).map((station) => ({
    id: `metro:${station.code}`,
    name: station.name,
    lat: station.latitude,
    lng: station.longitude,
    kind: "metro",
    stationCode: station.code,
    distanceMeters: Math.round(distanceMeters([lng, lat], [station.longitude, station.latitude])),
  })).filter((station) => station.distanceMeters <= radius).sort((a, b) => a.distanceMeters - b.distanceMeters);
}

/** Walking time at about 80 m per minute, the usual estimate for city walking. */
export function walkingLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "distância indisponível";
  if (meters < 60) return "aqui perto";
  const minutes = Math.max(1, Math.round(meters / 80));
  return `${minutes} min a pé`;
}
