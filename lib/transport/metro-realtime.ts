import {
  METRO_STATIONS_MAP,
  getPreviousStationCode,
  type MetroStationCatalog,
} from "./metro-catalog.ts";

export interface RawTrainArrival {
  fetchedAt?: string;
  chegada_em_minutos: number;
  id_trem: string;
  linha: string;
  sentido: string;
  destino_final: string;
  station: string;
  platform: string;
}

export interface ActiveTrainPosition {
  id: string;
  linha: string;
  sentido: string;
  destino_final: string;
  nextStationCode: string;
  minutesToArrival: number;
  lat: number;
  lng: number;
}

const LINES: Record<string, string> = { C: "Ceilândia", S: "Samambaia" };

/**
 * The line and destination of a train. servico is where it goes now: C, S or R, back to Central.
 * direcao is where it goes after that, or x while the operator does not say.
 */
function trainRoute(
  station: MetroStationCatalog,
  platform: string,
  direction: string,
  servico: unknown,
  direcao: unknown
) {
  const toCentral = direction === "Sentido Central";
  let linha: string = station.code === "CLA" && platform === "4" ? "Samambaia" : station.linha;
  if (linha === "Comum") {
    linha = LINES[String(servico).trim()] ?? (toCentral ? "Ceilândia" : LINES[String(direcao).trim()]) ?? "Comum";
  }
  return {
    linha,
    destino_final: toCentral ? "Central" : linha === "Comum" ? "Terminais" : `Terminal ${linha}`,
  };
}

export function normalizeMetroRealtime(payload: unknown): RawTrainArrival[] {
  if (!Array.isArray(payload)) return [];

  const arrivals: RawTrainArrival[] = [];
  for (const item of payload) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;

    const record = item as {
      station?: unknown;
      platform?: unknown;
      lista?: unknown;
      fetchedAt?: unknown;
    };

    if (typeof record.station !== "string") continue;
    if (!Object.hasOwn(METRO_STATIONS_MAP, record.station)) continue;
    if (record.platform == null) continue;

    const station = METRO_STATIONS_MAP[record.station];
    const platformKey = String(record.platform);
    if (!Object.hasOwn(station.platforms, platformKey)) continue;

    const direction = station.platforms[platformKey];
    if (typeof record.lista !== "string") continue;

    const fetchedAt =
      typeof record.fetchedAt === "string" ? record.fetchedAt : undefined;

    for (const raw of record.lista.split(";")) {
      const [minutes, service, id, , , destination] = raw.split(",");
      const trimmedMinutes = minutes?.trim() ?? "";
      const trimmedId = id?.trim() ?? "";
      if (!trimmedMinutes || !trimmedId) continue;

      const parsedMinutes = Number(trimmedMinutes);
      if (!Number.isFinite(parsedMinutes) || parsedMinutes < 0) continue;

      arrivals.push({
        id_trem: trimmedId,
        chegada_em_minutos: parsedMinutes,
        sentido: direction,
        ...trainRoute(station, platformKey, direction, service, destination),
        station: station.code,
        platform: platformKey,
        ...(fetchedAt !== undefined ? { fetchedAt } : {}),
      });
    }
  }

  return arrivals;
}

function resolveValidIsoTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : undefined;
}

function normalizePlatformKey(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isSafeInteger(raw)) {
    return String(raw);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.startsWith("platform_")
    ? trimmed.slice("platform_".length).trim() || null
    : trimmed;
}

/**
 * Converts the HTTP fallback response from `GET /api/metro/trens/all`
 * (`Record<stationCode, Record<`platform_${n}`, MetroTrainsResponse>>`)
 * into the same `RawTrainArrival[]` format consumed by the map train layer.
 */
export function normalizeAllMetroTrainsHttp(
  payload: unknown,
  fallbackFetchedAt?: string
): RawTrainArrival[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return [];
  }

  const fallbackTs = resolveValidIsoTimestamp(fallbackFetchedAt);
  const arrivals: RawTrainArrival[] = [];

  for (const [stationKey, platformsRecord] of Object.entries(
    payload as Record<string, unknown>
  )) {
    if (
      !platformsRecord ||
      typeof platformsRecord !== "object" ||
      Array.isArray(platformsRecord)
    ) {
      continue;
    }

    for (const [platformRecordKey, platformPayload] of Object.entries(
      platformsRecord as Record<string, unknown>
    )) {
      if (
        !platformPayload ||
        typeof platformPayload !== "object" ||
        Array.isArray(platformPayload)
      ) {
        continue;
      }

      const record = platformPayload as {
        estacao?: unknown;
        plataforma?: unknown;
        info?: { codigo?: unknown; plataforma_consultada?: unknown; sentido?: unknown };
        trens?: unknown;
        fetchedAt?: unknown;
        updatedAt?: unknown;
      };

      const candidateStation =
        typeof record.estacao === "string" && record.estacao.trim()
          ? record.estacao.trim()
          : typeof record.info?.codigo === "string" && record.info.codigo.trim()
            ? record.info.codigo.trim()
            : stationKey;

      if (!Object.hasOwn(METRO_STATIONS_MAP, candidateStation)) continue;
      const station = METRO_STATIONS_MAP[candidateStation];

      const platformKey =
        normalizePlatformKey(record.plataforma) ??
        normalizePlatformKey(record.info?.plataforma_consultada) ??
        normalizePlatformKey(platformRecordKey);

      if (!platformKey || !Object.hasOwn(station.platforms, platformKey)) {
        continue;
      }

      if (!Array.isArray(record.trens)) continue;

      const defaultDirection = station.platforms[platformKey];
      const fetchedAt =
        resolveValidIsoTimestamp(record.fetchedAt) ??
        resolveValidIsoTimestamp(record.updatedAt) ??
        fallbackTs;

      for (const rawTrain of record.trens) {
        if (!rawTrain || typeof rawTrain !== "object" || Array.isArray(rawTrain)) {
          continue;
        }
        const train = rawTrain as {
          id_trem?: unknown;
          chegada_em_minutos?: unknown;
          linha?: unknown;
          sentido?: unknown;
          destino_final?: unknown;
          raw?: { servico?: unknown; direcao?: unknown };
        };

        const rawId =
          typeof train.id_trem === "string"
            ? train.id_trem.trim()
            : typeof train.id_trem === "number" && Number.isFinite(train.id_trem)
              ? String(train.id_trem)
              : "";
        if (!rawId) continue;

        if (
          train.chegada_em_minutos === null ||
          train.chegada_em_minutos === undefined ||
          (typeof train.chegada_em_minutos === "string" &&
            train.chegada_em_minutos.trim() === "")
        ) {
          continue;
        }
        const parsedMinutes = Number(train.chegada_em_minutos);
        if (!Number.isFinite(parsedMinutes) || parsedMinutes < 0) continue;

        const sentido =
          typeof train.sentido === "string" && train.sentido.trim()
            ? train.sentido.trim()
            : typeof record.info?.sentido === "string" && record.info.sentido.trim()
              ? record.info.sentido.trim()
              : defaultDirection;

        const route = trainRoute(station, platformKey, sentido, train.raw?.servico, train.raw?.direcao);
        const linha =
          typeof train.linha === "string" && train.linha.trim() ? train.linha.trim() : route.linha;

        const destinoFinal =
          typeof train.destino_final === "string" && train.destino_final.trim()
            ? train.destino_final.trim()
            : route.destino_final;

        arrivals.push({
          id_trem: rawId,
          chegada_em_minutos: parsedMinutes,
          linha,
          sentido,
          destino_final: destinoFinal,
          station: station.code,
          platform: platformKey,
          ...(fetchedAt !== undefined ? { fetchedAt } : {}),
        });
      }
    }
  }

  return arrivals;
}

/**
 * Groups and processes raw train arrivals, selecting the closest upcoming station arrival
 * for each unique train, and calculates its interpolated coordinate.
 */
export function parseActiveTrains(
  arrivals: RawTrainArrival[]
): ActiveTrainPosition[] {
  const trainArrivalsMap = new Map<string, RawTrainArrival>();

  for (const arrival of arrivals) {
    if (!arrival.id_trem) continue;
    const existing = trainArrivalsMap.get(arrival.id_trem);
    // We want the most imminent arrival prediction for each unique train ID
    if (!existing || arrival.chegada_em_minutos < existing.chegada_em_minutos) {
      trainArrivalsMap.set(arrival.id_trem, arrival);
    }
  }

  const activeTrains: ActiveTrainPosition[] = [];

  for (const [id, arrival] of trainArrivalsMap.entries()) {
    const targetCode = arrival.station;
    if (!Object.hasOwn(METRO_STATIONS_MAP, targetCode)) continue;
    const targetStation = METRO_STATIONS_MAP[targetCode];

    const previousCode = getPreviousStationCode(
      targetCode,
      arrival.linha,
      arrival.sentido
    );
    const previousStation =
      previousCode && Object.hasOwn(METRO_STATIONS_MAP, previousCode)
        ? METRO_STATIONS_MAP[previousCode]
        : null;

    let lat = targetStation.latitude;
    let lng = targetStation.longitude;

    if (previousStation && arrival.chegada_em_minutos > 0) {
      // Interpolate along track segment between stations.
      // We assume an average transit time of 2.5 minutes between stations.
      const ratio = Math.max(
        0.15,
        Math.min(0.85, 1 - arrival.chegada_em_minutos / 2.5)
      );
      lat =
        previousStation.latitude +
        (targetStation.latitude - previousStation.latitude) * ratio;
      lng =
        previousStation.longitude +
        (targetStation.longitude - previousStation.longitude) * ratio;
    }

    activeTrains.push({
      id,
      linha: arrival.linha,
      sentido: arrival.sentido,
      destino_final: arrival.destino_final,
      nextStationCode: targetCode,
      minutesToArrival: arrival.chegada_em_minutos,
      lat,
      lng,
    });
  }

  return activeTrains;
}

function toGeoJsonFeatureId(rawId: string): string | number | undefined {
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (Number.isSafeInteger(numeric) && String(numeric) === trimmed) {
      return numeric;
    }
  }
  return trimmed;
}

/**
 * Converts active trains to GeoJSON features for map rendering.
 */
export function getMetroTrainsGeoJSON(
  trains: ActiveTrainPosition[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: trains.map((train) => ({
      type: "Feature",
      id: toGeoJsonFeatureId(train.id),
      geometry: {
        type: "Point",
        coordinates: [train.lng, train.lat],
      },
      properties: {
        id: train.id,
        linha: train.linha,
        sentido: train.sentido,
        destino_final: train.destino_final,
        nextStationCode: train.nextStationCode,
        minutesToArrival: train.minutesToArrival,
      },
    })),
  };
}
