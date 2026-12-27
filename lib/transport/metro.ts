import { getOrSetCache } from "./cache.ts";
import { fetchJson } from "./http.ts";
import type {
  MetroScheduleEntry,
  MetroStationsResponse,
  MetroTrainsResponse,
} from "./types";

const ONE_DAY = 24 * 60 * 60 * 1000;

export async function getMetroStations(
  signal?: AbortSignal
): Promise<MetroStationsResponse> {
  return getOrSetCache("metro:stations:v1", 7 * ONE_DAY, async () =>
    fetchJson<MetroStationsResponse>("/api/metro/estacoes", { signal })
  );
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
