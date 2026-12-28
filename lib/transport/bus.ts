import { getOrSetCache } from "./cache.ts";
import { fetchJson } from "./http.ts";
import type {
  BusLineRoutesResponse,
  BusLinesResponse,
  BusRoutesResponse,
  BusVehicle,
} from "./types";

const ONE_DAY = 24 * 60 * 60 * 1000;

export const ROUTE_DETAILS_TTL_MS = 7 * ONE_DAY;

export function routeDetailsCacheKey(routeId: number): string {
  return `bus:route-details:${routeId}:v2`;
}

// Cached loads are shared by every caller, so one caller's AbortSignal must not reach them.
export async function getBusLines(): Promise<BusLinesResponse> {
  return getOrSetCache("bus:lines:v1", ONE_DAY, async () =>
    fetchJson<BusLinesResponse>("/lines")
  );
}

/** Every line with the places in its name: larger than the list of lines, so only the search asks for it. */
export async function getLineNames(): Promise<Map<string, string>> {
  return getOrSetCache("bus:line-names:v1", ONE_DAY, async () => {
    const { routes } = await fetchJson<BusRoutesResponse>("/routes");
    return new Map(routes.map((route) => [route.shortName.trim(), route.longName]));
  });
}

export async function getLineRoutes(line: string): Promise<BusLineRoutesResponse> {
  return getOrSetCache(`bus:line-routes:${line}:v1`, ONE_DAY, async () =>
    fetchJson<BusLineRoutesResponse>(
      `/lines/${encodeURIComponent(line)}/routes`
    )
  );
}

export async function getRouteVehicles(
  routeId: number,
  signal?: AbortSignal
): Promise<{ routeId: number; total: number; vehicles: BusVehicle[] }> {
  return fetchJson<{ routeId: number; total: number; vehicles: BusVehicle[] }>(
    `/routes/${routeId}/vehicles`,
    { signal }
  );
}
