// Favorite bus stops ("Meu Ponto de Todo Dia") kept on this device, readable with useSyncExternalStore.

export const MAX_FAVORITE_STOPS = 12;
const MAX_LINES_PER_STOP = 30;

export interface FavoriteStop {
  stopId: number;
  name: string;
  lat: number;
  lng: number;
  lines: string[];
  distanceMeters?: number;
}

export interface FavoriteStopInput {
  stopId: number;
  name: string;
  lat: number;
  lng: number;
  lines?: readonly string[];
  distanceMeters?: number;
}

export interface ToggleFavoriteStopResult {
  saved: boolean;
  evicted: FavoriteStop | null;
  persisted: boolean;
}

const STORAGE_KEY = "antiwalk-favorite-stops";
const EVENT_NAME = `favorite-stops:${STORAGE_KEY}`;
const EMPTY_FAVORITE_STOPS: FavoriteStop[] = [];

export function isValidFavoriteStop(value: unknown): value is FavoriteStop {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const stop = value as Partial<FavoriteStop>;
  if (typeof stop.stopId !== "number" || !Number.isSafeInteger(stop.stopId) || stop.stopId <= 0) {
    return false;
  }
  if (typeof stop.name !== "string" || stop.name.trim().length === 0) {
    return false;
  }
  if (typeof stop.lat !== "number" || typeof stop.lng !== "number") {
    return false;
  }
  if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) {
    return false;
  }
  if (stop.lat < -90 || stop.lat > 90 || stop.lng < -180 || stop.lng > 180) {
    return false;
  }
  if (stop.lat === 0 && stop.lng === 0) {
    return false;
  }
  if (!Array.isArray(stop.lines) || !stop.lines.every((line) => typeof line === "string")) {
    return false;
  }
  return true;
}

function sanitizeLines(lines: readonly string[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
    if (clean.length >= MAX_LINES_PER_STOP) break;
  }
  return clean;
}

function sanitizeStop(stop: FavoriteStop): FavoriteStop {
  return {
    stopId: stop.stopId,
    name: stop.name.trim(),
    lat: stop.lat,
    lng: stop.lng,
    lines: sanitizeLines(stop.lines),
  };
}

function sanitizeStops(items: readonly unknown[]): FavoriteStop[] {
  const seen = new Set<number>();
  const result: FavoriteStop[] = [];
  for (const raw of items) {
    if (!isValidFavoriteStop(raw)) continue;
    if (seen.has(raw.stopId)) continue;
    seen.add(raw.stopId);
    result.push(sanitizeStop(raw));
    if (result.length >= MAX_FAVORITE_STOPS) break;
  }
  return result;
}

let cache: { raw: string | null; list: FavoriteStop[] } = {
  raw: null,
  list: EMPTY_FAVORITE_STOPS,
};
let memoryFallback: FavoriteStop[] | null = null;

/** Returns the same array reference until the stored value changes, as useSyncExternalStore requires. */
export function readFavoriteStops(): FavoriteStop[] {
  if (memoryFallback !== null) return memoryFallback;

  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return cache.list;
  }

  if (raw === cache.raw) return cache.list;

  let list: FavoriteStop[] = EMPTY_FAVORITE_STOPS;
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) {
      const sanitized = sanitizeStops(parsed);
      list = sanitized.length > 0 ? sanitized : EMPTY_FAVORITE_STOPS;
    }
  } catch {
    list = EMPTY_FAVORITE_STOPS;
  }

  cache = { raw, list };
  return list;
}

export function readFavoriteStopsOnServer(): FavoriteStop[] {
  return EMPTY_FAVORITE_STOPS;
}

function writeFavoriteStops(list: FavoriteStop[]): boolean {
  const sanitized = sanitizeStops(list);
  const stableNext = sanitized.length > 0 ? sanitized : EMPTY_FAVORITE_STOPS;
  const serialized = JSON.stringify(stableNext);
  let persisted = false;

  try {
    if (stableNext === EMPTY_FAVORITE_STOPS) {
      localStorage.removeItem(STORAGE_KEY);
      cache = { raw: null, list: EMPTY_FAVORITE_STOPS };
    } else {
      localStorage.setItem(STORAGE_KEY, serialized);
      cache = { raw: serialized, list: stableNext };
    }
    memoryFallback = null;
    persisted = true;
  } catch {
    persisted = false;
    memoryFallback = stableNext;
    cache = { raw: null, list: stableNext };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(EVENT_NAME));
  }
  return persisted;
}

export function isFavoriteStop(
  stopId: number,
  stops: readonly FavoriteStop[] = readFavoriteStops(),
): boolean {
  return stops.some((item) => item.stopId === stopId);
}

export function toggleFavoriteStop(input: FavoriteStopInput): ToggleFavoriteStopResult {
  const candidate = {
    stopId: input.stopId,
    name: input.name,
    lat: input.lat,
    lng: input.lng,
    lines: input.lines === undefined ? [] : [...input.lines],
  };

  if (!isValidFavoriteStop(candidate)) {
    return { saved: false, evicted: null, persisted: false };
  }

  const current = readFavoriteStops();
  const exists = current.some((item) => item.stopId === candidate.stopId);

  if (exists) {
    const persisted = writeFavoriteStops(current.filter((item) => item.stopId !== candidate.stopId));
    return { saved: false, evicted: null, persisted };
  }

  const clean = sanitizeStop(candidate);
  const evicted =
    current.length >= MAX_FAVORITE_STOPS
      ? current[MAX_FAVORITE_STOPS - 1] ?? null
      : null;
  const persisted = writeFavoriteStops([clean, ...current]);
  return { saved: true, evicted, persisted };
}

export function removeFavoriteStop(stopId: number): boolean {
  if (!Number.isSafeInteger(stopId) || stopId <= 0) return false;
  const current = readFavoriteStops();
  if (!current.some((item) => item.stopId === stopId)) return true;
  return writeFavoriteStops(current.filter((item) => item.stopId !== stopId));
}

export function subscribeFavoriteStops(notify: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== STORAGE_KEY) return;
    memoryFallback = null;
    notify();
  };
  window.addEventListener(EVENT_NAME, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT_NAME, notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** Resets in-memory cache state (intended for unit tests). */
export function resetFavoriteStopsCacheForTests(): void {
  cache = { raw: null, list: EMPTY_FAVORITE_STOPS };
  memoryFallback = null;
}
