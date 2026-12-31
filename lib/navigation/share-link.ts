// What a link opens: a bus line (with its direction), a metro station or a bus stop.
// Kept in the query string so the app stays a single page and old links keep working.
import { CURRENT_LOCATION, type Place } from "../transport/journeys.ts";

export type LinkedStop = Place & { stopId: number };

export type LinkTarget =
  | { line: string; direction?: number; station?: never; stop?: never }
  | { station: string; line?: never; direction?: never; stop?: never }
  | { stop: LinkedStop; line?: never; direction?: never; station?: never }
  | { line?: never; direction?: never; station?: never; stop?: never };

const LINE_PATTERN = /^[0-9A-Za-z.]{1,10}$/;
const STATION_PATTERN = /^[0-9A-Za-z]{2,4}$/;

function normalizeLine(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  return LINE_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeStation(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().toUpperCase() ?? "";
  return STATION_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeDirection(raw: string | number | null | undefined): 0 | 1 | undefined {
  if (raw === 0 || raw === 1) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "0") return 0;
    if (trimmed === "1") return 1;
  }
  return undefined;
}

export function readLinkTarget(search: string): LinkTarget {
  const params = new URLSearchParams(search);
  const line = normalizeLine(params.get("linha"));
  if (line) {
    const direction = normalizeDirection(params.get("sentido"));
    return direction !== undefined ? { line, direction } : { line };
  }

  const station = normalizeStation(params.get("estacao"));
  if (station) {
    return { station };
  }

  // "21807158,-15.79900,-47.92600,Quadra 5"
  const [, stopId, where = ""] = /^(\d{1,15}),(.*)$/.exec(params.get("parada") ?? "") ?? [];
  const place = readPlace(where);
  if (place && Number(stopId) > 0) return { stop: { ...place, stopId: Number(stopId) } };

  return {};
}

/** Query string for the current view, or an empty string for the home view. */
export function writeLinkTarget(target: LinkTarget): string {
  const params = new URLSearchParams();
  const line = normalizeLine(target.line);
  if (line) {
    params.set("linha", line);
    const direction = normalizeDirection(target.direction);
    if (direction === 1) params.set("sentido", "1");
  } else if (target.stop) {
    return `?parada=${target.stop.stopId},${writePlace(target.stop)}`;
  } else {
    const station = normalizeStation(target.station);
    if (station) {
      params.set("estacao", station);
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

const MAX_PLACE_NAME = 80;

// "-15.79900,-47.92600,Casa": a name can have commas too.
const writePlace = ({ lat, lng, name }: Place) =>
  `${lat.toFixed(5)},${lng.toFixed(5)},${encodeURIComponent(name.trim().slice(0, MAX_PLACE_NAME))}`;

function readPlace(raw: string | null): Place | null {
  const [, lat, lng, name = ""] = /^(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)(?:,(.*))?$/.exec(raw ?? "") ?? [];
  if (!lat || Math.abs(Number(lat)) > 90 || Math.abs(Number(lng)) > 180) return null;
  const label = name.trim().slice(0, MAX_PLACE_NAME);
  // Where someone else was is a fixed place for whoever opens the link.
  return { lat: Number(lat), lng: Number(lng), name: label && label !== CURRENT_LOCATION ? label : "Local no mapa" };
}

/** Query string that plans a journey. It never says where the person who shares it is. */
export function writePlanLink(origin: Place, destination: Place): string {
  const from = origin.name === CURRENT_LOCATION ? "" : `de=${writePlace(origin)}&`;
  return `?${from}para=${writePlace(destination)}`;
}

export function readPlanLink(search: string): { from: Place | null; goTo: Place } | null {
  const params = new URLSearchParams(search);
  const goTo = readPlace(params.get("para"));
  return goTo && { from: readPlace(params.get("de")), goTo };
}
