// Recent Origin -> Destination journey pairs kept on this device, readable with useSyncExternalStore.
import { distanceMeters } from "../geo/route-geometry.ts";
import type { Place } from "../transport/journeys.ts";

export interface RecentJourney {
  id: string;
  origin: Place;
  destination: Place;
  usedAt: number;
}

export interface RecordRecentJourneyResult {
  recorded: boolean;
  persisted: boolean;
  entry: RecentJourney | null;
}

export const MAX_RECENT_JOURNEYS = 6;
export const RECENT_JOURNEY_DEDUP_METERS = 50;

const STORAGE_KEY = "antiwalk-recent-journeys";
const EVENT_NAME = `recent-journeys:${STORAGE_KEY}`;
const EMPTY_RECENT_JOURNEYS: readonly RecentJourney[] = Object.freeze([]);
const GENERIC_LOCATION_NAME = "minha localizacao";

export function isValidRecentPlace(value: unknown): value is Place {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const place = value as Partial<Place>;
  if (typeof place.name !== "string" || place.name.trim().length === 0) return false;
  if (typeof place.lat !== "number" || typeof place.lng !== "number") return false;
  if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return false;
  if (place.lat < -90 || place.lat > 90 || place.lng < -180 || place.lng > 180) return false;
  if (place.lat === 0 && place.lng === 0) return false;
  return true;
}

function sanitizePlace(place: Place): Place {
  const clean: Place = {
    name: place.name.trim(),
    lat: place.lat,
    lng: place.lng,
  };
  if (typeof place.id === "string" && place.id.trim().length > 0) clean.id = place.id.trim();
  if (typeof place.kind === "string" && place.kind.trim().length > 0) clean.kind = place.kind.trim();
  if (typeof place.stationCode === "string" && place.stationCode.trim().length > 0) {
    clean.stationCode = place.stationCode.trim();
  }
  if (place.provider === "geoapify") clean.provider = "geoapify";
  if (typeof place.typeLabel === "string" && place.typeLabel.trim().length > 0) {
    clean.typeLabel = place.typeLabel.trim();
  }
  if (typeof place.categoryLabel === "string" && place.categoryLabel.trim().length > 0) {
    clean.categoryLabel = place.categoryLabel.trim();
  }
  if (typeof place.address === "string" || place.address === null) {
    clean.address = place.address;
  }
  return clean;
}

function normalizePlaceName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function isSameRecentPlace(a: Place, b: Place): boolean {
  const dist = distanceMeters([a.lng, a.lat], [b.lng, b.lat]);
  if (Number.isFinite(dist) && dist < RECENT_JOURNEY_DEDUP_METERS) {
    return true;
  }
  const normA = normalizePlaceName(a.name);
  const normB = normalizePlaceName(b.name);
  if (normA.length === 0 || normA !== normB) return false;
  // "Minha localização" changes coordinates across the city, so only deduplicate it by proximity.
  if (normA === GENERIC_LOCATION_NAME) return false;
  return true;
}

function isSameJourneyPair(
  a: Pick<RecentJourney, "origin" | "destination">,
  b: Pick<RecentJourney, "origin" | "destination">,
): boolean {
  return (
    isSameRecentPlace(a.origin, b.origin) &&
    isSameRecentPlace(a.destination, b.destination)
  );
}

function createRecentJourneyId(origin: Place, destination: Place, usedAt: number): string {
  const oLat = Math.round(origin.lat * 10_000);
  const oLng = Math.round(origin.lng * 10_000);
  const dLat = Math.round(destination.lat * 10_000);
  const dLng = Math.round(destination.lng * 10_000);
  return `rj:${oLat},${oLng}->${dLat},${dLng}:${usedAt}`;
}

function isValidRecentJourneyEntry(value: unknown): value is RecentJourney {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Partial<RecentJourney>;
  if (typeof entry.id !== "string" || entry.id.trim().length === 0) return false;
  if (typeof entry.usedAt !== "number" || !Number.isFinite(entry.usedAt) || entry.usedAt < 0) {
    return false;
  }
  return isValidRecentPlace(entry.origin) && isValidRecentPlace(entry.destination);
}

function normalizeList(entries: readonly RecentJourney[]): readonly RecentJourney[] {
  const deduped: RecentJourney[] = [];
  for (const item of entries) {
    const clean: RecentJourney = {
      id: item.id.trim(),
      origin: sanitizePlace(item.origin),
      destination: sanitizePlace(item.destination),
      usedAt: item.usedAt,
    };
    if (deduped.some((existing) => isSameJourneyPair(existing, clean))) continue;
    deduped.push(clean);
    if (deduped.length >= MAX_RECENT_JOURNEYS) break;
  }
  return deduped.length === 0 ? EMPTY_RECENT_JOURNEYS : deduped;
}

function parseRecentJourneys(raw: string | null): readonly RecentJourney[] {
  if (!raw) return EMPTY_RECENT_JOURNEYS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_RECENT_JOURNEYS;
    const valid = parsed.filter(isValidRecentJourneyEntry);
    return normalizeList(valid);
  } catch {
    return EMPTY_RECENT_JOURNEYS;
  }
}

let cache: { raw: string | null; value: readonly RecentJourney[] } = {
  raw: null,
  value: EMPTY_RECENT_JOURNEYS,
};
let memoryFallback: readonly RecentJourney[] | null = null;

export function readRecentJourneys(): readonly RecentJourney[] {
  if (memoryFallback !== null) return memoryFallback;

  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return cache.value;
  }

  if (raw === cache.raw) return cache.value;
  const value = parseRecentJourneys(raw);
  cache = { raw, value };
  return value;
}

export function readRecentJourneysOnServer(): readonly RecentJourney[] {
  return EMPTY_RECENT_JOURNEYS;
}

function writeRecentJourneys(entries: readonly RecentJourney[]): boolean {
  const normalized = normalizeList(entries);
  const serialized = JSON.stringify(normalized);
  let persisted = false;

  try {
    if (normalized.length === 0) {
      localStorage.removeItem(STORAGE_KEY);
      cache = { raw: null, value: EMPTY_RECENT_JOURNEYS };
    } else {
      localStorage.setItem(STORAGE_KEY, serialized);
      cache = { raw: serialized, value: normalized };
    }
    memoryFallback = null;
    persisted = true;
  } catch {
    persisted = false;
    memoryFallback = normalized;
    cache = { raw: null, value: normalized };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(EVENT_NAME));
  }
  return persisted;
}

export function recordRecentJourney(
  origin: Place,
  destination: Place,
  now = Date.now(),
): RecordRecentJourneyResult {
  if (!isValidRecentPlace(origin) || !isValidRecentPlace(destination)) {
    return { recorded: false, persisted: false, entry: null };
  }

  const cleanOrigin = sanitizePlace(origin);
  const cleanDestination = sanitizePlace(destination);
  const timestamp = Number.isFinite(now) && now >= 0 ? Math.floor(now) : Date.now();
  const entry: RecentJourney = {
    id: createRecentJourneyId(cleanOrigin, cleanDestination, timestamp),
    origin: cleanOrigin,
    destination: cleanDestination,
    usedAt: timestamp,
  };

  const current = readRecentJourneys();
  const withoutDuplicate = current.filter((item) => !isSameJourneyPair(item, entry));
  const next = [entry, ...withoutDuplicate].slice(0, MAX_RECENT_JOURNEYS);
  const persisted = writeRecentJourneys(next);
  return { recorded: true, persisted, entry };
}

export function removeRecentJourney(id: string): boolean {
  const current = readRecentJourneys();
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length) return true;
  return writeRecentJourneys(next);
}

export function clearRecentJourneys(): boolean {
  return writeRecentJourneys(EMPTY_RECENT_JOURNEYS);
}

export function subscribeRecentJourneys(notify: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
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
export function resetRecentJourneysCacheForTests(): void {
  cache = { raw: null, value: EMPTY_RECENT_JOURNEYS };
  memoryFallback = null;
}
