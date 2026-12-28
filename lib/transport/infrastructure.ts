import { distanceMeters } from "../geo/route-geometry.ts";
import { fetchJson, HttpError } from "./http.ts";
import type {
  InfrastructureSource,
  MetroStation,
  MetroStationEntrance,
  MetroStationsResponse,
  WheelchairAccess,
} from "./types.ts";

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function parseWheelchairAccess(value: unknown): WheelchairAccess | null {
  if (value === "yes" || value === "no" || value === "limited") {
    return value;
  }
  return null;
}

/** Validates OSM / infrastructure attribution metadata at the network boundary. */
export function parseInfrastructureSource(
  raw: unknown,
): InfrastructureSource | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const attribution =
    typeof candidate.attribution === "string"
      ? candidate.attribution.trim()
      : "";
  if (!attribution || !isSafeHttpUrl(candidate.url)) {
    return null;
  }

  const updatedAt =
    typeof candidate.updatedAt === "string" &&
    Number.isFinite(Date.parse(candidate.updatedAt))
      ? candidate.updatedAt
      : undefined;
  const provider =
    typeof candidate.provider === "string" && candidate.provider.trim()
      ? candidate.provider.trim()
      : undefined;
  const license = isSafeHttpUrl(candidate.license)
    ? candidate.license.trim()
    : undefined;

  return {
    attribution,
    url: candidate.url.trim(),
    ...(updatedAt ? { updatedAt } : {}),
    ...(provider ? { provider } : {}),
    ...(license ? { license } : {}),
  };
}

/** Validates and deduplicates metro station entrances returned by /api/metro/estacoes. */
export function parseStationEntrances(raw: unknown): MetroStationEntrance[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const entrances: MetroStationEntrance[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    const osmNodeId = candidate.osmNodeId;
    if (
      typeof osmNodeId !== "number" ||
      !Number.isSafeInteger(osmNodeId) ||
      osmNodeId <= 0 ||
      seen.has(osmNodeId)
    ) {
      continue;
    }
    if (!isValidCoord(candidate.lat, candidate.lng)) continue;

    const rawName =
      typeof candidate.name === "string" ? candidate.name.trim() : "";
    seen.add(osmNodeId);
    entrances.push({
      osmNodeId,
      lat: candidate.lat,
      lng: candidate.lng as number,
      name: rawName || null,
      wheelchair: parseWheelchairAccess(candidate.wheelchair),
    });
  }

  return entrances;
}

/** Validates and deduplicates metro station service labels. */
export function parseStationServices(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const services: string[] = [];

  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    services.push(trimmed);
  }

  return services;
}

/** Normalizes a single station entry while degrading silently when optional fields are absent. */
export function normalizeMetroStation(raw: unknown): MetroStation | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.nome !== "string" ||
    !candidate.nome.trim() ||
    typeof candidate.linha !== "string" ||
    !candidate.plataformas ||
    typeof candidate.plataformas !== "object" ||
    Array.isArray(candidate.plataformas)
  ) {
    return null;
  }

  const plataformas: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    candidate.plataformas as Record<string, unknown>,
  )) {
    if (typeof value === "string" && value.trim()) {
      plataformas[key] = value.trim();
    }
  }

  const entrances = parseStationEntrances(candidate.entrances);
  const services = parseStationServices(candidate.services);
  const source = parseInfrastructureSource(candidate.source);

  return {
    nome: candidate.nome.trim(),
    linha: candidate.linha.trim(),
    plataformas,
    ...(services.length > 0 ? { services } : {}),
    ...(entrances.length > 0 ? { entrances } : {}),
    ...(source ? { source } : {}),
  };
}

export function normalizeMetroStationsResponse(
  raw: unknown,
): MetroStationsResponse {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const normalized: MetroStationsResponse = {};
  for (const [code, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!code || code === "__proto__" || code === "constructor" || code === "prototype") {
      continue;
    }
    const station = normalizeMetroStation(value);
    if (station) {
      normalized[code] = station;
    }
  }
  return normalized;
}

/**
 * Produces a distinct, concise label for each entrance.
 * Falls back to "Acesso N" when unnamed, and disambiguates duplicate names.
 */
export function entranceDisplayName(
  entrance: Pick<MetroStationEntrance, "name">,
  index: number,
  allEntrances: readonly Pick<MetroStationEntrance, "name">[],
): string {
  const numberLabel = `Acesso ${index + 1}`;
  const rawName = entrance.name?.trim();
  if (!rawName) return numberLabel;

  const lower = rawName.toLowerCase();
  const duplicateCount = allEntrances.reduce(
    (count, item) =>
      item.name?.trim().toLowerCase() === lower ? count + 1 : count,
    0,
  );
  return duplicateCount > 1 ? `${numberLabel} · ${rawName}` : rawName;
}

export function wheelchairAccessLabel(
  wheelchair: WheelchairAccess | null,
): string | null {
  switch (wheelchair) {
    case "yes":
      return "Acessível";
    case "limited":
      return "Acesso limitado";
    case "no":
      return "Não acessível";
    default:
      return null;
  }
}

export interface StationEntrancesSummary {
  total: number;
  wheelchairYes: number;
  wheelchairLimited: number;
  wheelchairNo: number;
  countLabel: string;
  wheelchairSummary: string | null;
}

export function summarizeStationEntrances(
  entrances: readonly MetroStationEntrance[],
): StationEntrancesSummary {
  const total = entrances.length;
  let wheelchairYes = 0;
  let wheelchairLimited = 0;
  let wheelchairNo = 0;

  for (const entrance of entrances) {
    if (entrance.wheelchair === "yes") wheelchairYes++;
    else if (entrance.wheelchair === "limited") wheelchairLimited++;
    else if (entrance.wheelchair === "no") wheelchairNo++;
  }

  const countLabel =
    total === 1 ? "1 acesso mapeado" : `${total} acessos mapeados`;

  let wheelchairSummary: string | null = null;
  if (wheelchairYes > 0) {
    const base =
      wheelchairYes === 1
        ? "1 acessível para cadeira de rodas"
        : `${wheelchairYes} acessíveis para cadeira de rodas`;
    wheelchairSummary =
      wheelchairLimited > 0
        ? `${base} · ${wheelchairLimited} ${wheelchairLimited === 1 ? "limitado" : "limitados"}`
        : base;
  } else if (wheelchairLimited > 0) {
    wheelchairSummary =
      wheelchairLimited === 1
        ? "1 com acessibilidade limitada"
        : `${wheelchairLimited} com acessibilidade limitada`;
  } else if (wheelchairNo > 0) {
    wheelchairSummary =
      wheelchairNo === total
        ? "Sem acesso acessível marcado no OSM"
        : `${wheelchairNo} ${wheelchairNo === 1 ? "marcado como não acessível" : "marcados como não acessíveis"}`;
  }

  return {
    total,
    wheelchairYes,
    wheelchairLimited,
    wheelchairNo,
    countLabel,
    wheelchairSummary,
  };
}

export interface NearestEntranceResult {
  entrance: MetroStationEntrance;
  index: number;
  distanceMeters: number;
}

export function findNearestEntrance(
  entrances: readonly MetroStationEntrance[],
  userLocation: { lat: number; lng: number } | null | undefined,
): NearestEntranceResult | null {
  if (
    entrances.length === 0 ||
    !userLocation ||
    !isValidCoord(userLocation.lat, userLocation.lng)
  ) {
    return null;
  }

  let best: NearestEntranceResult | null = null;
  for (let i = 0; i < entrances.length; i++) {
    const entrance = entrances[i];
    if (!isValidCoord(entrance.lat, entrance.lng)) continue;
    const dist = distanceMeters(
      [userLocation.lng, userLocation.lat],
      [entrance.lng, entrance.lat],
    );
    if (!Number.isFinite(dist)) continue;
    if (!best || dist < best.distanceMeters) {
      best = { entrance, index: i, distanceMeters: dist };
    }
  }

  return best
    ? { ...best, distanceMeters: Math.round(best.distanceMeters) }
    : null;
}

export function formatEntranceDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "";
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
  }
  return `${Math.round(meters)} m`;
}

export interface StopInfrastructure {
  stopId: string;
  name: string | null;
  shelter: boolean | null;
  bench: boolean | null;
  distanceMeters: number | null;
  osmNodeId: number | null;
  source: InfrastructureSource | null;
}

export interface StopInfrastructureChip {
  kind: "shelter" | "bench";
  present: boolean;
  label: string;
}

/** Validates GET /stops/:stopId/infrastructure at the network boundary. */
export function parseStopInfrastructure(
  raw: unknown,
): StopInfrastructure | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const stopId =
    typeof candidate.stopId === "string" || typeof candidate.stopId === "number"
      ? String(candidate.stopId).trim()
      : "";
  if (!stopId) return null;

  const name =
    typeof candidate.name === "string" && candidate.name.trim()
      ? candidate.name.trim()
      : null;
  const shelter = typeof candidate.shelter === "boolean" ? candidate.shelter : null;
  const bench = typeof candidate.bench === "boolean" ? candidate.bench : null;
  const distance =
    typeof candidate.distanceMeters === "number" &&
    Number.isFinite(candidate.distanceMeters) &&
    candidate.distanceMeters >= 0
      ? Math.round(candidate.distanceMeters)
      : null;
  const osmNodeId =
    typeof candidate.osmNodeId === "number" &&
    Number.isSafeInteger(candidate.osmNodeId) &&
    candidate.osmNodeId > 0
      ? candidate.osmNodeId
      : null;
  const source = parseInfrastructureSource(candidate.source);

  return {
    stopId,
    name,
    shelter,
    bench,
    distanceMeters: distance,
    osmNodeId,
    source,
  };
}

/** Builds visible chips ONLY for non-null boolean values; null means unknown and yields nothing. */
export function getStopInfrastructureChips(
  infra: StopInfrastructure | null | undefined,
): StopInfrastructureChip[] {
  if (!infra) return [];
  const chips: StopInfrastructureChip[] = [];

  if (infra.shelter === true) {
    chips.push({ kind: "shelter", present: true, label: "Com abrigo" });
  } else if (infra.shelter === false) {
    chips.push({ kind: "shelter", present: false, label: "Sem abrigo" });
  }

  if (infra.bench === true) {
    chips.push({ kind: "bench", present: true, label: "Com banco" });
  } else if (infra.bench === false) {
    chips.push({ kind: "bench", present: false, label: "Sem banco" });
  }

  return chips;
}

/**
 * Fetches stop shelter/bench metadata.
 * Degrades silently to null on 400/404/503 or malformed payloads.
 */
export async function getStopInfrastructure(
  stopId: number,
  signal?: AbortSignal,
): Promise<StopInfrastructure | null> {
  if (!Number.isSafeInteger(stopId) || stopId <= 0) {
    return null;
  }
  try {
    const raw = await fetchJson<unknown>(`/stops/${stopId}/infrastructure`, {
      signal,
      timeoutMs: 12_000,
    });
    return parseStopInfrastructure(raw);
  } catch (error) {
    if (
      error instanceof HttpError &&
      (error.status === 400 || error.status === 404 || error.status === 503)
    ) {
      return null;
    }
    throw error;
  }
}
