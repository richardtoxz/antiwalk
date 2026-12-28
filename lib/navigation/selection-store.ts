// A small list of search selections kept in localStorage, readable with useSyncExternalStore.
import type { SearchSelection } from "@/lib/transport/types";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isSelection(value: unknown): value is SearchSelection {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<SearchSelection>;
  if (!isNonEmptyString(item.id) || !isNonEmptyString(item.title) || typeof item.subtitle !== "string") {
    return false;
  }
  if (item.type === "line") {
    return isNonEmptyString(item.shortName);
  }
  if (item.type === "station") {
    return isNonEmptyString(item.stationCode);
  }
  return false;
}

function sanitizeSelections(items: readonly unknown[], max: number): SearchSelection[] {
  const seen = new Set<string>();
  const result: SearchSelection[] = [];
  for (const raw of items) {
    if (!isSelection(raw)) continue;
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    result.push(raw);
    if (result.length >= max) break;
  }
  return result;
}

const EMPTY: SearchSelection[] = [];

export function createSelectionStore(key: string, max: number) {
  const event = `selection-store:${key}`;
  let cache: { raw: string | null; list: SearchSelection[] } = { raw: null, list: EMPTY };
  let memoryFallback: SearchSelection[] | null = null;

  /** Returns the same array until the stored value changes, as useSyncExternalStore requires. */
  const read = (): SearchSelection[] => {
    if (memoryFallback !== null) return memoryFallback;

    let raw: string | null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      return cache.list;
    }

    if (raw === cache.raw) return cache.list;

    let list: SearchSelection[] = EMPTY;
    try {
      const parsed: unknown = JSON.parse(raw ?? "[]");
      if (Array.isArray(parsed)) {
        const sanitized = sanitizeSelections(parsed, max);
        list = sanitized.length > 0 ? sanitized : EMPTY;
      }
    } catch {
      list = EMPTY;
    }

    cache = { raw, list };
    return list;
  };

  /**
   * Persists sanitized, deduplicated selections. Falls back to in-memory storage when
   * localStorage is unavailable or full, returning true only when persistence succeeded.
   */
  const write = (list: SearchSelection[]): boolean => {
    const next = sanitizeSelections(list, max);
    const stableNext = next.length > 0 ? next : EMPTY;
    const serialized = JSON.stringify(stableNext);
    let persisted = false;

    try {
      localStorage.setItem(key, serialized);
      persisted = true;
      memoryFallback = null;
      cache = { raw: serialized, list: stableNext };
    } catch {
      persisted = false;
      memoryFallback = stableNext;
      cache = { raw: null, list: stableNext };
    }

    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(event));
    }
    return persisted;
  };

  const subscribe = (notify: () => void) => {
    if (typeof window === "undefined") return () => {};
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== key) return;
      memoryFallback = null;
      notify();
    };
    window.addEventListener(event, notify);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(event, notify);
      window.removeEventListener("storage", onStorage);
    };
  };

  return { read, write, subscribe, readOnServer: () => EMPTY };
}

export const recentsStore = createSelectionStore("transporte-df-recent-searches", 6);

export function rememberSearch(item: SearchSelection): boolean {
  if (!isSelection(item)) return false;
  return recentsStore.write([item, ...recentsStore.read().filter((r) => r.id !== item.id)]);
}
