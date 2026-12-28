"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQueries } from "@tanstack/react-query";
import type * as GeoJSON from "geojson";
import { createRouteLineFeatureCollection, createStopsFeatureCollection } from "@/lib/map/features";
import type { Vehicle3D } from "@/lib/map/transit-3d-layer";
import { locateOnLine, type LngLat } from "@/lib/map/vehicle-motion";
import { getLineRoutes } from "@/lib/transport/bus";
import { getErrorMessage, useActiveRoutesDetailsSWR, useBusRealtimeData } from "@/lib/transport/hooks";
import { HttpError } from "@/lib/transport/http";
import { positionQuality } from "@/lib/transport/quality";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import { stopsAhead } from "@/lib/transport/rides";
import type { BusRouteDetailsResponse } from "@/lib/transport/types";
import type { RideCandidate } from "../RidePanel";
import { resolveEffectiveDirections, type Boarding } from "./useTransitSelection";
import type { DirectionalBusVehicle } from "./useVehicleAnimation";

/**
 * Resolves bus line routes, SWR route details, effective directions, realtime bus vehicles,
 * map GeoJSON collections, and focused-line UI state (strictly scoped to focusedLine).
 */
export function useBusLineData({
  selectedLines,
  focusedLine,
  lineDirections,
  boardings,
  routeOverrides,
}: {
  selectedLines: string[];
  focusedLine: string | null;
  lineDirections: Record<string, number>;
  boardings: Record<string, Boarding>;
  routeOverrides: Record<string, number>;
}) {
  const lineRoutesQueries = useQueries({
    queries: selectedLines.map((line) => ({
      queryKey: transportQueryKeys.bus.lineRoutes(line),
      queryFn: () => getLineRoutes(line),
      staleTime: 24 * 60 * 60 * 1000,
    })),
  });

  // Serialize resolved routeIds per selected line so memo dependencies stay simple primitives.
  const resolvedRouteKey = selectedLines
    .map((line, idx) => {
      const raw = routeOverrides[line] ?? lineRoutesQueries[idx]?.data?.routes?.[0]?.routeId;
      const valid = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : "";
      return `${line}=${valid}`;
    })
    .join("|");

  const activeRouteIds = useMemo(() => {
    const ids: number[] = [];
    if (!resolvedRouteKey) return ids;
    for (const pair of resolvedRouteKey.split("|")) {
      const idStr = pair.slice(pair.lastIndexOf("=") + 1);
      if (!idStr) continue;
      const id = Number(idStr);
      if (Number.isFinite(id) && id > 0) ids.push(id);
    }
    return ids;
  }, [resolvedRouteKey]);

  const {
    routesData,
    staleRoutes,
    loadingRoutes,
    errors: detailErrors,
    retry: retryRouteDetails,
  } = useActiveRoutesDetailsSWR(activeRouteIds);

  const activeBusRoutesData = useMemo(() => {
    const map: Record<string, BusRouteDetailsResponse> = {};
    if (!resolvedRouteKey) return map;
    for (const pair of resolvedRouteKey.split("|")) {
      const sep = pair.lastIndexOf("=");
      const line = pair.slice(0, sep);
      const idStr = pair.slice(sep + 1);
      if (!line || !idStr) continue;
      const routeId = Number(idStr);
      if (!Number.isFinite(routeId)) continue;
      const details = routesData[routeId];
      if (details) map[line] = details;
    }
    return map;
  }, [resolvedRouteKey, routesData]);

  const effectiveLineDirections = useMemo(
    () => resolveEffectiveDirections(selectedLines, lineDirections, activeBusRoutesData, boardings),
    [selectedLines, lineDirections, activeBusRoutesData, boardings],
  );

  const {
    busVehiclesByTrip,
    isFallback: isSseFallback,
    statusByLine,
    updatesByLine,
  } = useBusRealtimeData(selectedLines, activeBusRoutesData);

  // Match each vehicle to its running direction (recovering when GPS lags on previous trip).
  const { directionMatchedVehicles, otherWay } = useMemo(() => {
    const tripToDir: Record<string, number> = {};
    const dirLines: Record<string, { directionId: number; line: LngLat[] }[]> = {};

    for (const [line, routeData] of Object.entries(activeBusRoutesData)) {
      for (const trip of routeData.trips) tripToDir[`${line}:${trip.tripId}`] = trip.directionId;
      for (const dir of routeData.directions) tripToDir[`${line}:${dir.tripId}`] = dir.directionId;
      dirLines[line] = routeData.directions
        .map((d) => ({
          directionId: d.directionId,
          line: (d.tripDetails?.coordinates ?? []).map(([lat, lng]) => [lng, lat] as LngLat),
        }))
        .filter((d) => d.line.length >= 2);
    }

    const list: DirectionalBusVehicle[] = [];
    const otherWay: Record<string, number> = {};
    for (const [key, vehicles] of Object.entries(busVehiclesByTrip)) {
      const sep = key.lastIndexOf(":");
      const line = key.slice(0, sep);
      const tripId = key.slice(sep + 1);
      const selectedDir = effectiveLineDirections[line] ?? 0;
      const tripDir = tripToDir[`${line}:${tripId}`];
      const shapes = dirLines[line] ?? [];
      const own = shapes.find((s) => s.directionId === tripDir);

      for (const vehicle of vehicles) {
        let directionId = tripDir;
        if (own && shapes.length > 1 && (locateOnLine(own.line, [vehicle.lng, vehicle.lat])?.distance ?? 0) > 60) {
          const other = shapes.find(
            (s) => s !== own && (locateOnLine(s.line, [vehicle.lng, vehicle.lat])?.distance ?? Infinity) <= 25,
          );
          if (other) directionId = other.directionId;
        }
        if (directionId === selectedDir) list.push(vehicle);
        else if (directionId !== undefined && positionQuality(vehicle) !== "expired") {
          otherWay[line] = (otherWay[line] ?? 0) + 1;
        }
      }
    }
    return { directionMatchedVehicles: list, otherWay };
  }, [busVehiclesByTrip, activeBusRoutesData, effectiveLineDirections]);

  // Filter vehicles and cached-route status strictly by focusedLine (Fix P0).
  const focusedBusVehicles = useMemo(
    () => (focusedLine ? directionMatchedVehicles.filter((v) => v.lineShortName === focusedLine) : []),
    [directionMatchedVehicles, focusedLine],
  );

  const focusedLineIndex = focusedLine ? selectedLines.indexOf(focusedLine) : -1;
  const focusedRouteId = focusedLine
    ? activeBusRoutesData[focusedLine]?.route.routeId ??
      routeOverrides[focusedLine] ??
      lineRoutesQueries[focusedLineIndex]?.data?.routes?.[0]?.routeId
    : undefined;

  const isBusLoading = Boolean(
    focusedLineIndex >= 0 &&
      (lineRoutesQueries[focusedLineIndex]?.isLoading ||
        (focusedRouteId !== undefined && loadingRoutes[focusedRouteId] && !routesData[focusedRouteId])),
  );

  const lineError = lineRoutesQueries[focusedLineIndex]?.error;
  const busError = lineError
    ? lineError instanceof HttpError && lineError.status === 404
      ? `Não encontramos a linha ${focusedLine}. Confira o número na busca.`
      : getErrorMessage(lineError)
    : focusedRouteId !== undefined
      ? (detailErrors[focusedRouteId] ?? null)
      : null;

  const hasFocusedCachedRoute = Boolean(focusedRouteId !== undefined && staleRoutes[focusedRouteId]);
  const busLastUpdate = focusedLine ? (updatesByLine[focusedLine] ?? null) : null;
  const focusedBusStatus = focusedLine ? statusByLine[focusedLine] : undefined;

  const routeLineFeatures = useMemo(
    () => createRouteLineFeatureCollection(activeBusRoutesData, effectiveLineDirections, staleRoutes),
    [activeBusRoutesData, effectiveLineDirections, staleRoutes],
  );

  const routeStopsFeatures = useMemo(
    () => createStopsFeatureCollection(activeBusRoutesData, effectiveLineDirections),
    [activeBusRoutesData, effectiveLineDirections],
  );

  const toVehicles3D = useCallback(
    (collection: GeoJSON.FeatureCollection<GeoJSON.Point>): Vehicle3D[] =>
      collection.features.map((feature) => {
        const line = String(feature.properties?.lineShortName ?? "");
        const routeData = activeBusRoutesData[line];
        const direction = routeData?.directions.find((d) => d.directionId === (effectiveLineDirections[line] ?? 0));
        return {
          key: `${line}:${feature.properties?.vehicleId}`,
          lng: feature.geometry.coordinates[0],
          lat: feature.geometry.coordinates[1],
          heading: Number(feature.properties?.heading ?? 0),
          color: String(feature.properties?.color ?? "#F5A300"),
          line,
          destination: direction?.tripDetails?.tripName ?? routeData?.route.longName ?? "",
        };
      }),
    [activeBusRoutesData, effectiveLineDirections],
  );

  const toVehicles3DRef = useRef(toVehicles3D);
  useEffect(() => {
    toVehicles3DRef.current = toVehicles3D;
  }, [toVehicles3D]);

  const buildRideCandidate = useCallback(
    (key: string): RideCandidate | null => {
      const vehicle = directionMatchedVehicles.find((v) => `${v.lineShortName}:${v.vehicleId}` === key);
      if (!vehicle) return null;
      const line = vehicle.lineShortName;
      const routeData = activeBusRoutesData[line];
      const directionId = effectiveLineDirections[line] ?? 0;
      const direction = routeData?.directions.find((d) => d.directionId === directionId);
      const trip =
        routeData?.trips.find(
          (t) => String(t.tripId) === String(vehicle.tripId) && t.directionId === directionId && t.tripDetails,
        ) ?? (direction?.tripDetails ? direction : null);
      const details = trip?.tripDetails;
      if (!routeData || !trip || !details) return null;
      const shape = details.coordinates.map(([lat, lng]) => [lng, lat] as LngLat);
      return {
        line,
        routeId: routeData.route.routeId,
        tripId: Number(trip.tripId),
        directionId,
        vehicleId: String(vehicle.vehicleId),
        headsign:
          details.tripName || details.stops.at(-1)?.name || (directionId === 0 ? "Ida" : "Volta"),
        color: routeData.route.color ?? "#F5A300",
        stops: stopsAhead(shape, details.stops, [vehicle.lng, vehicle.lat]),
      };
    },
    [directionMatchedVehicles, activeBusRoutesData, effectiveLineDirections],
  );

  const retryBus = useCallback(() => {
    retryRouteDetails();
    if (focusedLineIndex >= 0) {
      void lineRoutesQueries[focusedLineIndex]?.refetch();
    }
  }, [retryRouteDetails, focusedLineIndex, lineRoutesQueries]);

  return {
    activeBusRoutesData,
    effectiveLineDirections,
    directionMatchedVehicles,
    focusedBusVehicles,
    busesOtherWay: (focusedLine && otherWay[focusedLine]) || 0,
    isBusLoading,
    busError,
    hasFocusedCachedRoute,
    busLastUpdate,
    focusedBusStatus,
    isSseFallback,
    routeLineFeatures,
    routeStopsFeatures,
    toVehicles3DRef,
    buildRideCandidate,
    retryBus,
  };
}
