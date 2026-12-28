import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import {
  crowdingAgeLabel,
  crowdingLabel,
  getActiveCrowding,
} from "../transport/crowding.ts";
import {
  entranceDisplayName,
  parseStationEntrances,
  wheelchairAccessLabel,
} from "../transport/infrastructure.ts";
import { positionQuality, positionAgeLabel } from "../transport/quality.ts";
import type {
  BusRouteDetailsResponse,
  BusVehicle,
  MetroStation,
  WheelchairAccess,
} from "@/lib/transport/types";

export const ROUTE_SOURCE_ID = "bus-route-source";
export const ROUTE_LAYER_ID = "bus-route-layer";
export const STOPS_SOURCE_ID = "bus-stops-source";
export const STOPS_LAYER_ID = "bus-stops-layer";
export const VEHICLES_SOURCE_ID = "bus-vehicles-source";
export const VEHICLES_LAYER_ID = "bus-vehicles-layer";
export const METRO_ENTRANCES_SOURCE_ID = "metro-entrances-source";
export const METRO_ENTRANCES_LAYER_ID = "metro-entrances-layer";
export const METRO_ENTRANCES_MIN_ZOOM = 15;

export function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Marks the popup button that starts a shared ride on the bus. */
export const START_RIDE_ATTRIBUTE = "data-start-ride";

/** Validates that a geographic coordinate is finite, within WGS84 bounds, and not Null Island (0, 0). */
export function isValidLngLat(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

export function vehiclePopup(
  vehicle: BusVehicle & { lineShortName: string },
  now: number,
  { canStartRide = false }: { canStartRide?: boolean } = {},
) {
  const delay = vehicle.delayMinutes;
  const hasDelay = typeof delay === "number" && Number.isFinite(delay);
  const status = !hasDelay
    ? "Atraso não informado"
    : delay > 0
      ? `${delay} min de atraso`
      : delay < 0
        ? `${Math.abs(delay)} min adiantado`
        : "No horário informado";
  const isFresh = positionQuality(vehicle, now) === "fresh";
  const badge = isFresh
    ? '<span class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cta/25 px-2.5 py-0.5 text-[11px] font-semibold text-foreground"><span class="h-1.5 w-1.5 rounded-full bg-cta" aria-hidden="true"></span>Ao vivo</span>'
    : '<span class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12"><span class="h-1.5 w-1.5 rounded-full bg-foreground/50" aria-hidden="true"></span>Sem confirmação</span>';
  const crowding = getActiveCrowding(vehicle.crowding, now);
  const crowdingRow = crowding
    ? `<div class="font-medium text-foreground">Lotação: ${escapeHtml(crowdingLabel(crowding.level))} <span class="font-normal text-foreground/75">· ${escapeHtml(crowdingAgeLabel(crowding, now))}</span></div>`
    : "";
  const ride = canStartRide
    ? `<button type="button" ${START_RIDE_ATTRIBUTE} class="glass-interactive mt-3 min-h-11 w-full rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground">Estou neste ônibus</button>`
    : "";
  return `<div class="min-w-[220px] max-w-[264px] p-1 text-foreground"><div class="flex flex-wrap items-start justify-between gap-2 pr-8"><div class="min-w-0"><div class="text-sm font-bold leading-tight tabular-nums">Linha ${escapeHtml(vehicle.lineShortName)}</div><div class="mt-0.5 text-xs text-foreground/75 tabular-nums">Veículo ${escapeHtml(vehicle.vehicleId)}</div></div>${badge}</div><div class="mt-2.5 space-y-1 rounded-xl bg-foreground/[0.06] px-2.5 py-2 text-xs dark:bg-white/[0.08]"><div class="font-medium text-foreground">${escapeHtml(status)}</div><div class="text-foreground/75 tabular-nums">${escapeHtml(positionAgeLabel(vehicle, now))}</div>${crowdingRow}${isFresh ? "" : '<div class="text-[11px] font-medium text-amber-900 dark:text-amber-300">Posição sem confirmação recente.</div>'}</div>${ride}</div>`;
}

export function latLngToLngLat(lat: number, lng: number): [number, number] {
  return [lng, lat];
}

export function createRouteLineFeatureCollection(
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>,
  lineDirections: Record<string, number>,
  staleRoutes: Record<number, boolean>,
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];

  Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
    const selectedDirectionId = lineDirections[line] ?? 0;
    const direction = routeData.directions.find(
      (d) => d.directionId === selectedDirectionId,
    );

    if (direction && direction.tripDetails) {
      const coordinates = direction.tripDetails.coordinates
        .filter(([lat, lng]) => isValidLngLat(lat, lng))
        .map(([lat, lng]) => latLngToLngLat(lat, lng));

      if (coordinates.length >= 2) {
        const isStale = Boolean(staleRoutes[routeData.route.routeId]);
        features.push({
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates,
          },
          properties: {
            lineShortName: line,
            directionId: selectedDirectionId,
            color: routeData.route.color ?? "#F5A300",
            isStale,
          },
        });
      }
    }
  });

  return {
    type: "FeatureCollection",
    features,
  };
}

export function createStopsFeatureCollection(
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>,
  lineDirections: Record<string, number>,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
    const selectedDirectionId = lineDirections[line] ?? 0;
    const direction = routeData.directions.find(
      (d) => d.directionId === selectedDirectionId,
    );

    if (direction && direction.tripDetails) {
      const validStops = direction.tripDetails.stops.filter((stop) => isValidLngLat(stop.lat, stop.lng));
      validStops.forEach((stop, index) => {
        features.push({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: latLngToLngLat(stop.lat, stop.lng),
          },
          properties: {
            stopId: stop.stopId,
            name: stop.name,
            lineShortName: line,
            // First and last stops stay on the map at every zoom.
            isEdge: index === 0 || index === validStops.length - 1,
            color: routeData.route.color ?? "#F5A300",
          },
        });
      });
    }
  });

  return {
    type: "FeatureCollection",
    features,
  };
}

export function createVehicleFeatureCollection(
  vehicles: (BusVehicle & { lineShortName: string })[],
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>,
  now: number,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: vehicles
      .filter((vehicle) => isValidLngLat(vehicle.lat, vehicle.lng))
      .map((vehicle) => {
        const routeData = activeBusRoutesData[vehicle.lineShortName];
        const hasDelay = typeof vehicle.delayMinutes === "number" && Number.isFinite(vehicle.delayMinutes);
        const heading = typeof vehicle.heading === "number" && Number.isFinite(vehicle.heading) ? vehicle.heading : 0;
        return {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: latLngToLngLat(vehicle.lat, vehicle.lng),
          },
          properties: {
            vehicleId: vehicle.vehicleId,
            delayMinutes: hasDelay ? vehicle.delayMinutes! : 0,
            delayKnown: hasDelay,
            observedAt: vehicle.observedAt,
            quality: positionQuality(vehicle, now),
            heading,
            lineShortName: vehicle.lineShortName,
            color: routeData?.route.color ?? "#F5A300",
          },
        };
      }),
  };
}

export function createMetroEntrancesFeatureCollection(
  station: MetroStation | undefined,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const entrances = parseStationEntrances(station?.entrances);
  return {
    type: "FeatureCollection",
    features: entrances
      .filter((entrance) => isValidLngLat(entrance.lat, entrance.lng))
      .map((entrance, index) => ({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: latLngToLngLat(entrance.lat, entrance.lng),
        },
        properties: {
          osmNodeId: entrance.osmNodeId,
          label: entranceDisplayName(entrance, index, entrances),
          name: entrance.name ?? "",
          wheelchair: entrance.wheelchair ?? "unknown",
          stationName: station?.nome ?? "",
        },
      })),
  };
}

export function metroEntrancePopup(properties: {
  label?: unknown;
  stationName?: unknown;
  wheelchair?: unknown;
}): string {
  const label = String(properties.label || "Acesso da estação");
  const stationName = String(properties.stationName || "");
  const wheelchairRaw = properties.wheelchair;
  const wheelchair: WheelchairAccess | null =
    wheelchairRaw === "yes" ||
    wheelchairRaw === "no" ||
    wheelchairRaw === "limited"
      ? wheelchairRaw
      : null;
  const wheelchairText = wheelchairAccessLabel(wheelchair);
  const wheelchairBadge = wheelchairText
    ? `<div class="mt-1.5 inline-flex items-center rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-semibold text-foreground dark:bg-white/12">${escapeHtml(wheelchairText)}</div>`
    : "";
  const stationLine = stationName
    ? `<div class="mt-0.5 text-xs text-foreground/75">Estação ${escapeHtml(stationName)}</div>`
    : "";
  return `<div class="min-w-[180px] max-w-[240px] p-1 text-foreground"><div class="text-sm font-bold leading-snug">${escapeHtml(label)}</div>${stationLine}${wheelchairBadge}</div>`;
}

export function upsertGeoJsonSource(
  map: MapLibreMap,
  sourceId: string,
  data: GeoJSON.FeatureCollection,
): void {
  const existing = map.getSource(sourceId) as GeoJSONSource | undefined;
  if (existing) {
    existing.setData(data);
    return;
  }

  map.addSource(sourceId, {
    type: "geojson",
    data,
  });
}

export function safelyRunMapOperation(operation: string, task: () => void): void {
  try {
    task();
  } catch (error) {
    console.error(`[map] Failed during ${operation}`, error);
  }
}
