import { readCacheEntry, writeCacheEntry } from "./cache.ts";
import { fetchJson } from "./http.ts";
import { localTime } from "./journeys.ts";

export interface LineTimetable {
  routeId: number;
  /** Calendar day in Brasília, like 2026-12-28. */
  date: string;
  /** Null stopName when variants of the line leave from different stops. */
  directions: { directionId: number; stopName: string | null; departures: string[] }[];
  /** Some trips were left out: their calendar has exceptions the server cannot read. */
  unconfirmed: boolean;
  /** A holiday on which the buses follow the Sunday timetable. */
  holiday?: boolean;
}

export function getLineTimetable(
  routeId: number,
  date: string,
  stopId: number | null,
  signal?: AbortSignal,
): Promise<LineTimetable> {
  const stop = stopId === null ? "" : `&stopId=${stopId}`;
  return fetchJson<LineTimetable>(`/routes/${routeId}/timetable?date=${date}${stop}`, { signal });
}

export interface StopTimetable extends Pick<LineTimetable, "date" | "unconfirmed" | "holiday"> {
  stopId: number;
  lines: { routeId: number; line: string; headsign: string; departures: string[] }[];
}

/** The day of a stop, from the copy on the device when there is no connection. */
export async function getStopTimetable(stopId: number, date: string, signal?: AbortSignal): Promise<StopTimetable> {
  // One copy for each day of the week, so that they do not pile up.
  const key = `bus:stop-timetable:${stopId}:${new Date(date).getUTCDay()}`;
  try {
    const timetable = await fetchJson<StopTimetable>(`/stops/${stopId}/timetable?date=${date}`, { signal });
    void writeCacheEntry(key, timetable, 7 * DAY_MS);
    return timetable;
  } catch (error) {
    const saved = await readCacheEntry<StopTimetable>(key);
    if (saved?.data.date === date) return saved.data;
    throw error;
  }
}

/** The buses of a stop in time order, or only those of one line. */
export function stopDepartures(timetable: StopTimetable | undefined, only: string | null = null) {
  return (timetable?.lines ?? [])
    .filter(({ line }) => only === null || line === only)
    .flatMap(({ line, headsign, departures }) => departures.map((at) => ({ at, line, headsign })))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The next buses of a stop by the timetable alone, like "Programado: 0.110 08:14 · 0.147 08:20". */
export function scheduledLabel(timetable: StopTimetable | undefined, now: number): string {
  const next = stopDepartures(timetable).filter(({ at }) => Date.parse(at) >= now).slice(0, 3);
  return next.length ? `Programado: ${next.map(({ line, at }) => `${line} ${localTime(at)}`).join(" · ")}` : "";
}

const DAY_MS = 86_400_000;
const WEEKEND = { 0: "Domingo", 6: "Sábado" } as Record<number, string>;

/** Today, tomorrow and the next weekend, whose timetables differ. */
export function timetableDays(now: number): { date: string; label: string }[] {
  // Brasília has been at UTC-3 all year since 2019.
  const today = now - 3 * 3_600_000;
  return [0, 1, 2, 3, 4, 5, 6]
    .map((offset) => {
      const day = new Date(today + offset * DAY_MS);
      const date = day.toISOString().slice(0, 10);
      const weekend = WEEKEND[day.getUTCDay()];
      const label = ["Hoje", "Amanhã"][offset] ?? (weekend && `${weekend} ${date.slice(8)}/${date.slice(5, 7)}`);
      return { date, label };
    })
    .filter((day): day is { date: string; label: string } => Boolean(day.label));
}

/** Departures under each hour, in order: 05 → 05:10, 05:40. */
export function departuresByHour(departures: readonly string[]): [string, string[]][] {
  const hours = new Map<string, string[]>();
  for (const departure of departures) {
    const hour = localTime(departure).slice(0, 2);
    hours.set(hour, [...(hours.get(hour) ?? []), departure]);
  }
  return [...hours];
}

/** What is left of today, like "Próxima às 08:14, última às 23:40". */
export function remainingDeparturesLabel(departures: readonly string[], now: number): string {
  if (departures.length === 0) return "Sem saídas hoje";
  const left = departures.filter((departure) => Date.parse(departure) >= now);
  if (left.length === 0) return `Sem mais saídas hoje. A última foi às ${localTime(departures[departures.length - 1])}`;
  if (left.length === 1) return `Última saída de hoje às ${localTime(left[0])}`;
  return `Próxima às ${localTime(left[0])}, última às ${localTime(left[left.length - 1])}`;
}
