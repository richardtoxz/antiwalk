// Pure helpers that turn transit data into map sources, shared by the map view.
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import { positionQuality, positionAgeLabel } from "../transport/quality.ts";
import type { BusRouteDetailsResponse, BusVehicle } from "@/lib/transport/types";

export const ROUTE_SOURCE_ID = "bus-route-source";
export const ROUTE_LAYER_ID = "bus-route-layer";
export const STOPS_SOURCE_ID = "bus-stops-source";
export const STOPS_LAYER_ID = "bus-stops-layer";
export const VEHICLES_SOURCE_ID = "bus-vehicles-source";
export const VEHICLES_LAYER_ID = "bus-vehicles-layer";

export function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
/** Marks the popup button that starts a shared ride on the bus. */
export const START_RIDE_ATTRIBUTE = "data-start-ride";

export function vehiclePopup(vehicle: BusVehicle & { lineShortName: string }, now: number, { canStartRide = false }: { canStartRide?: boolean } = {}) {
  const delay = vehicle.delayMinutes;
  const status = delay == null ? 'Atraso não informado' : delay > 0 ? `${delay} min de atraso` : delay < 0 ? `${Math.abs(delay)} min adiantado` : 'No horário informado';
  const isFresh = positionQuality(vehicle, now) === 'fresh';
  const badge = isFresh
    ? '<span class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cta/20 px-2.5 py-0.5 text-[11px] font-semibold text-foreground"><span class="h-1.5 w-1.5 rounded-full bg-cta" aria-hidden="true"></span>Ao vivo</span>'
    : '<span class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"><span class="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" aria-hidden="true"></span>Sem confirmação</span>';
  const ride = canStartRide
    ? `<button type="button" ${START_RIDE_ATTRIBUTE} class="glass-interactive mt-3 min-h-11 w-full rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground">Estou neste ônibus</button>`
    : '';
  return `<div class="min-w-[220px] max-w-[264px] p-1 text-foreground"><div class="flex flex-wrap items-start justify-between gap-2 pr-8"><div class="min-w-0"><div class="text-sm font-bold leading-tight tabular-nums">Linha ${escapeHtml(vehicle.lineShortName)}</div><div class="mt-0.5 text-xs text-muted-foreground tabular-nums">Veículo ${escapeHtml(vehicle.vehicleId)}</div></div>${badge}</div><div class="mt-2.5 space-y-1 rounded-xl bg-muted/60 px-2.5 py-2 text-xs"><div class="font-medium text-foreground">${escapeHtml(status)}</div><div class="text-muted-foreground tabular-nums">${escapeHtml(positionAgeLabel(vehicle, now))}</div>${isFresh ? '' : '<div class="text-[11px] font-medium text-amber-800 dark:text-amber-300">Posição sem confirmação recente.</div>'}</div>${ride}</div>`;
}

export function latLngToLngLat(lat: number, lng: number): [number, number] {
  return [lng, lat];
}

export function createRouteLineFeatureCollection(
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>,
  lineDirections: Record<string, number>,
  staleRoutes: Record<number, boolean>
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];

  Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
    const selectedDirectionId = lineDirections[line] ?? 0;
    const direction = routeData.directions.find(
      (d) => d.directionId === selectedDirectionId
    );

    if (direction && direction.tripDetails) {
      const coordinates = direction.tripDetails.coordinates
        .map(([lat, lng]) => latLngToLngLat(lat, lng))
        .filter((value) => Number.isFinite(value[0]) && Number.isFinite(value[1]));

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
  lineDirections: Record<string, number>
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
    const selectedDirectionId = lineDirections[line] ?? 0;
    const direction = routeData.directions.find(
      (d) => d.directionId === selectedDirectionId
    );

    if (direction && direction.tripDetails) {
      const stops = direction.tripDetails.stops;
      stops.forEach((stop, index) => {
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
            isEdge: index === 0 || index === stops.length - 1,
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
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>, now: number
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: vehicles
      .filter((vehicle) => Number.isFinite(vehicle.lat) && Number.isFinite(vehicle.lng))
      .map((vehicle) => {
        const routeData = activeBusRoutesData[vehicle.lineShortName];
        return {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: latLngToLngLat(vehicle.lat, vehicle.lng),
          },
          properties: {
            vehicleId: vehicle.vehicleId,
            delayMinutes: vehicle.delayMinutes ?? 0,
            delayKnown: vehicle.delayMinutes != null,
            observedAt: vehicle.observedAt,
            quality: positionQuality(vehicle, now),
            heading: vehicle.heading ?? 0,
            lineShortName: vehicle.lineShortName,
            color: routeData?.route.color ?? "#F5A300",
          },
        };
      }),
  };
}

export function upsertGeoJsonSource(
  map: MapLibreMap,
  sourceId: string,
  data: GeoJSON.FeatureCollection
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
