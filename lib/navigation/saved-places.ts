// Saved Home and Work shortcuts kept on this device, readable with useSyncExternalStore.
import type { Place } from "../transport/journeys.ts";

export type SavedPlaceSlot = "home" | "work";

export interface SavedPlaces {
  home: Place | null;
  work: Place | null;
}

export interface SavePlaceResult {
  updated: boolean;
  persisted: boolean;
}

const STORAGE_KEY = "antiwalk-saved-places";
const EVENT_NAME = `saved-places:${STORAGE_KEY}`;
const EMPTY_SAVED_PLACES: SavedPlaces = Object.freeze({ home: null, work: null });

export function isValidSavedPlace(value: unknown): value is Place {
  if (!value || typeof value !== "object") return false;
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
  if (typeof place.id === "string" && place.id.trim().length > 0) clean.id = place.id;
  if (typeof place.kind === "string" && place.kind.trim().length > 0) clean.kind = place.kind;
  if (typeof place.stationCode === "string" && place.stationCode.trim().length > 0) clean.stationCode = place.stationCode;
  if (place.provider === "geoapify") clean.provider = "geoapify";
  if (typeof place.typeLabel === "string" && place.typeLabel.trim().length > 0) clean.typeLabel = place.typeLabel;
  if (typeof place.categoryLabel === "string" && place.categoryLabel.trim().length > 0) clean.categoryLabel = place.categoryLabel;
  if (typeof place.address === "string" || place.address === null) clean.address = place.address;
  return clean;
}

function parseSavedPlaces(raw: string | null): SavedPlaces {
  if (!raw) return EMPTY_SAVED_PLACES;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return EMPTY_SAVED_PLACES;
    const record = parsed as Record<string, unknown>;
    const home = isValidSavedPlace(record.home) ? sanitizePlace(record.home) : null;
    const work = isValidSavedPlace(record.work) ? sanitizePlace(record.work) : null;
    if (!home && !work) return EMPTY_SAVED_PLACES;
    return { home, work };
  } catch {
    return EMPTY_SAVED_PLACES;
  }
}

let cache: { raw: string | null; value: SavedPlaces } = { raw: null, value: EMPTY_SAVED_PLACES };
let memoryFallback: SavedPlaces | null = null;

export function readSavedPlaces(): SavedPlaces {
  if (memoryFallback !== null) return memoryFallback;

  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return cache.value;
  }

  if (raw === cache.raw) return cache.value;
  const value = parseSavedPlaces(raw);
  cache = { raw, value };
  return value;
}

export function readSavedPlacesOnServer(): SavedPlaces {
  return EMPTY_SAVED_PLACES;
}

function writeSavedPlaces(next: SavedPlaces): boolean {
  const normalized = !next.home && !next.work ? EMPTY_SAVED_PLACES : next;
  const serialized = JSON.stringify(normalized);
  let persisted = false;

  try {
    if (normalized === EMPTY_SAVED_PLACES) {
      localStorage.removeItem(STORAGE_KEY);
      cache = { raw: null, value: EMPTY_SAVED_PLACES };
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

export function saveSavedPlace(slot: SavedPlaceSlot, place: Place): SavePlaceResult {
  if (!isValidSavedPlace(place)) {
    return { updated: false, persisted: false };
  }
  const current = readSavedPlaces();
  const next: SavedPlaces = {
    ...current,
    [slot]: sanitizePlace(place),
  };
  const persisted = writeSavedPlaces(next);
  return { updated: true, persisted };
}

export function clearSavedPlace(slot: SavedPlaceSlot): boolean {
  const current = readSavedPlaces();
  const next: SavedPlaces = {
    ...current,
    [slot]: null,
  };
  return writeSavedPlaces(next);
}

export function subscribeSavedPlaces(notify: () => void): () => void {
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
export function resetSavedPlacesCacheForTests(): void {
  cache = { raw: null, value: EMPTY_SAVED_PLACES };
  memoryFallback = null;
}
