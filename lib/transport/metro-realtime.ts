import {
  METRO_STATIONS_MAP,
  getPreviousStationCode,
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

      const normalizedService = service?.trim();
      const normalizedDestination = destination?.trim();
      const line =
        direction === "Sentido Central"
          ? normalizedService === "S"
            ? "Samambaia"
            : "Ceilândia"
          : station.linha === "Comum"
            ? normalizedDestination === "C"
              ? "Ceilândia"
              : "Samambaia"
            : station.linha;

      arrivals.push({
        id_trem: trimmedId,
        chegada_em_minutos: parsedMinutes,
        linha: line,
        sentido: direction,
        destino_final:
          direction === "Sentido Central" ? "Central" : `Terminal ${line}`,
        station: station.code,
        platform: platformKey,
        ...(fetchedAt !== undefined ? { fetchedAt } : {}),
      });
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
