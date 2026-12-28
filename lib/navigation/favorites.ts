// Favorite lines and stations, kept on this device.
import type { SearchSelection } from "@/lib/transport/types";
import { createSelectionStore, isSelection } from "./selection-store.ts";

export const MAX_FAVORITES = 12;

export interface ToggleFavoriteResult {
  saved: boolean;
  evicted: SearchSelection | null;
  persisted: boolean;
}

const store = createSelectionStore("antiwalk-favorites", MAX_FAVORITES);

export const readFavorites = store.read;
export const readFavoritesOnServer = store.readOnServer;
export const subscribeFavorites = store.subscribe;

export function toggleFavorite(item: SearchSelection): ToggleFavoriteResult {
  if (!isSelection(item)) {
    return { saved: false, evicted: null, persisted: false };
  }

  const current = store.read();
  const exists = current.some((f) => f.id === item.id);

  if (exists) {
    const persisted = store.write(current.filter((f) => f.id !== item.id));
    return { saved: false, evicted: null, persisted };
  }

  const evicted = current.length >= MAX_FAVORITES ? current[MAX_FAVORITES - 1] ?? null : null;
  const persisted = store.write([item, ...current]);
  return { saved: true, evicted, persisted };
}

export function lineSelection(shortName: string, longName?: string): SearchSelection {
  const clean = shortName.trim();
  return {
    id: `line-${clean}`,
    type: "line",
    title: `Linha ${clean}`,
    subtitle: longName?.trim() || "Ônibus DF",
    shortName: clean,
  };
}

export function stationSelection(code: string, name?: string, line?: string): SearchSelection {
  const clean = code.trim();
  const cleanLine = line?.trim();
  return {
    id: `station-${clean}`,
    type: "station",
    title: name?.trim() || clean,
    subtitle: cleanLine ? `Metrô DF - Linha ${cleanLine}` : "Metrô DF",
    stationCode: clean,
  };
}
