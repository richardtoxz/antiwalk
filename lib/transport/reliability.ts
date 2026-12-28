import { fetchJson } from "./http.ts";

export interface RouteReliability {
  observedDays: number;
  /** Null while there are too few samples for this hour and kind of day. */
  meanDelaySeconds: number | null;
  meanHeadwaySeconds: number | null;
}

export async function getRouteReliability(
  routeId: number,
  tripId?: string | number,
  signal?: AbortSignal,
): Promise<RouteReliability> {
  const query = tripId ? `?tripId=${encodeURIComponent(tripId)}` : "";
  return fetchJson<RouteReliability>(`/routes/${routeId}/reliability${query}`, { signal });
}

/** One or two days are not a habit. */
const MIN_DAYS = 3;

/** What usually happens at this hour, or null while the history is too short to say. */
export function reliabilityLabel({
  observedDays,
  meanDelaySeconds: delay,
  meanHeadwaySeconds: headway,
}: RouteReliability): string | null {
  const minutes = (seconds: number) => Math.max(1, Math.round(Math.abs(seconds) / 60));
  const parts: string[] = [];
  if (observedDays < MIN_DAYS) return null;
  if (typeof delay === "number") {
    parts.push(
      Math.abs(delay) < 60
        ? "costuma ser pontual"
        : `costuma ${delay > 0 ? "atrasar" : "adiantar"} ${minutes(delay)} min`,
    );
  }
  if (headway) parts.push(`passa a cada ${minutes(headway)} min`);
  if (!parts.length) return null;
  return `Neste horário ${parts.join(" e ")} (${observedDays} dias observados).`;
}
