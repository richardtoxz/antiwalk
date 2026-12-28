import { createCache, getOrSetCache } from "./cache.ts";
import { fetchJson } from "./http.ts";
import type {
  MetroScheduleEntry,
  MetroStationsResponse,
  MetroTrain,
  MetroTrainsResponse,
} from "./types";

export type AllMetroTrainsPlatformPayload = Partial<MetroTrainsResponse> & {
  estacao?: string;
  plataforma?: string | number;
  updatedAt?: string;
  trens?: MetroTrain[];
};

export type AllMetroTrainsResponse = Record<
  string,
  Record<string, AllMetroTrainsPlatformPayload>
>;

const ONE_DAY = 24 * 60 * 60 * 1000;

export async function getMetroStations(): Promise<MetroStationsResponse> {
  return getOrSetCache("metro:stations:v3", 7 * ONE_DAY, async () =>
    fetchJson<MetroStationsResponse>("/api/metro/estacoes")
  );
}

export async function getMetroSchedule(
  signal?: AbortSignal
): Promise<MetroScheduleEntry[]> {
  return fetchJson<MetroScheduleEntry[]>("/api/metro/schedule", { signal });
}

/** Less than the 15 s between two rounds of the server. */
const TRAINS_TTL_MS = 12_000;
const trainsCache = createCache({ store: null });

/**
 * Asked for again at each message of the socket, which repeats the same trains to everybody whenever somebody
 * opens the app: one request for each round is enough.
 */
export async function getMetroTrainsByPlatform(
  stationCode: string,
  platform: string
): Promise<MetroTrainsResponse> {
  const path = `/api/metro/trens/${encodeURIComponent(stationCode)}/${encodeURIComponent(platform)}`;
  return trainsCache.getOrSetCache(path, TRAINS_TTL_MS, () =>
    fetchJson<MetroTrainsResponse>(path, { timeoutMs: 12000 })
  );
}

/** Global HTTP fallback returning trains across all stations and platforms. */
export async function getAllMetroTrains(
  signal?: AbortSignal
): Promise<AllMetroTrainsResponse> {
  return fetchJson<AllMetroTrainsResponse>("/api/metro/trens/all", {
    timeoutMs: 12000,
    signal,
  });
}
