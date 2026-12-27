import { getOrSetCache } from "./cache.ts";
import { fetchJson } from "./http.ts";
import { isUsableRouteDetails } from "./quality.ts";
import type {
  BusLineRoutesResponse,
  BusLinesResponse,
  BusRouteDetailsResponse,
  MonitorRouteResponse,
  BusVehicle,
} from "./types";

const ONE_DAY = 24 * 60 * 60 * 1000;

export const ROUTE_DETAILS_TTL_MS = 7 * ONE_DAY;

export function routeDetailsCacheKey(routeId: number): string {
  return `bus:route-details:${routeId}:v2`;
}

export async function getBusLines(
  signal?: AbortSignal
): Promise<BusLinesResponse> {
  return getOrSetCache("bus:lines:v1", ONE_DAY, async () =>
    fetchJson<BusLinesResponse>("/lines", { signal })
  );
}

export async function getLineRoutes(
  line: string,
  signal?: AbortSignal
): Promise<BusLineRoutesResponse> {
  return getOrSetCache(`bus:line-routes:${line}:v1`, ONE_DAY, async () =>
    fetchJson<BusLineRoutesResponse>(
      `/lines/${encodeURIComponent(line)}/routes`,
      { signal }
    )
  );
}

export async function getRouteDetails(
  routeId: number,
  signal?: AbortSignal
): Promise<BusRouteDetailsResponse> {
  return getOrSetCache(
    routeDetailsCacheKey(routeId),
    ROUTE_DETAILS_TTL_MS,
    async () =>
      fetchJson<BusRouteDetailsResponse>(`/routes/${routeId}`, {
        timeoutMs: 20000,
        signal,
      }),
    { validate: isUsableRouteDetails }
  );
}

export async function startRouteMonitoring(
  routeId: number,
  signal?: AbortSignal
): Promise<MonitorRouteResponse> {
  return fetchJson<MonitorRouteResponse>(`/monitor/${routeId}`, {
    method: "POST",
    signal,
  });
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
