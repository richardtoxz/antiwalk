// How full a bus is, as passengers report it. The backend forgets each report after 18 minutes.
import { fetchJson } from "./http.ts";

export const CROWDING_LEVELS = { empty: "Vazio", moderate: "Moderado", crowded: "Lotado" } as const;
export type CrowdingLevel = keyof typeof CROWDING_LEVELS;

export interface Crowding {
  level: CrowdingLevel;
  updatedAt: string;
  expiresAt: string;
}

/** "Lotado · há 3 min", or null when nobody reported it lately. */
export function crowdingLabel(crowding: Crowding | null | undefined, now: number): string | null {
  if (!crowding || !CROWDING_LEVELS[crowding.level] || !(Date.parse(crowding.expiresAt) > now)) return null;
  const minutes = Math.floor((now - Date.parse(crowding.updatedAt)) / 60_000);
  return `${CROWDING_LEVELS[crowding.level]} · ${minutes > 0 ? `há ${minutes} min` : "agora"}`;
}

const crowdingPath = (vehicleId: string) => `/vehicles/${encodeURIComponent(vehicleId)}/crowding`;

export async function getCrowding(vehicleId: string, signal?: AbortSignal): Promise<Crowding | null> {
  return (await fetchJson<{ crowding: Crowding | null }>(crowdingPath(vehicleId), { signal })).crowding ?? null;
}

export async function reportCrowding(vehicleId: string, level: CrowdingLevel, token: string): Promise<Crowding | null> {
  const { crowding } = await fetchJson<{ crowding: Crowding | null }>(crowdingPath(vehicleId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level, ...(token ? { "cf-turnstile-response": token } : {}) }),
  });
  return crowding ?? null;
}
