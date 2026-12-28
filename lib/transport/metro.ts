import { getOrSetCache } from "./cache.ts";
import { fetchJson } from "./http.ts";
import { normalizeMetroStationsResponse } from "./infrastructure.ts";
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

export async function getMetroStations(
  signal?: AbortSignal
): Promise<MetroStationsResponse> {
  return getOrSetCache("metro:stations:v2", 7 * ONE_DAY, async () => {
    const raw = await fetchJson<unknown>("/api/metro/estacoes", { signal });
    return normalizeMetroStationsResponse(raw);
  });
}

export async function getMetroSchedule(
  signal?: AbortSignal
): Promise<MetroScheduleEntry[]> {
  return fetchJson<MetroScheduleEntry[]>("/api/metro/schedule", { signal });
}

export async function getMetroTrainsByPlatform(
  stationCode: string,
  platform: string,
  signal?: AbortSignal
): Promise<MetroTrainsResponse> {
  return fetchJson<MetroTrainsResponse>(
    `/api/metro/trens/${encodeURIComponent(stationCode)}/${encodeURIComponent(platform)}`,
    { timeoutMs: 12000, signal }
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
