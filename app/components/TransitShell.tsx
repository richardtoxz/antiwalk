"use client";

import { useQueryClient, useQueries } from "@tanstack/react-query";
import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, GeoJSONSource } from "maplibre-gl";
import { busIconId } from "@/lib/map/bus-icon";
import { bearing, distanceMeters, easeOut, locateOnLine, pathBetween, pointAlong, snapToRoute, type LngLat } from "@/lib/map/vehicle-motion";
import { markSlow3D, readBusRenderMode, resolveUses3D, writeBusRenderMode, type BusRenderMode } from "@/lib/map/render-mode";
import type { Transit3DLayer, Vehicle3D } from "@/lib/map/transit-3d-layer";
import { readLinkTarget, writeLinkTarget } from "@/lib/navigation/share-link";
import { BACKEND_BACK_EVENT } from "@/lib/transport/connection";
import { lineSelection, readFavorites, readFavoritesOnServer, stationSelection, subscribeFavorites, toggleFavorite } from "@/lib/navigation/favorites";

import type * as GeoJSON from "geojson";
import {
  ROUTE_SOURCE_ID,
  ROUTE_LAYER_ID,
  STOPS_SOURCE_ID,
  STOPS_LAYER_ID,
  VEHICLES_SOURCE_ID,
  VEHICLES_LAYER_ID,
  escapeHtml,
  vehiclePopup,
  START_RIDE_ATTRIBUTE,
  latLngToLngLat,
  createRouteLineFeatureCollection,
  createStopsFeatureCollection,
  createVehicleFeatureCollection,
  upsertGeoJsonSource,
  safelyRunMapOperation,
} from "@/lib/map/features";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MapPin, X } from 'lucide-react';
import { positionQuality } from '@/lib/transport/quality';
import { usePageVisible, useVisibleClock } from '@/lib/transport/visibility';
import type { Place, JourneyOption } from '@/lib/transport/journeys';
import { readOwnRide, readOwnRideOnServer, stopsAhead, subscribeOwnRide } from '@/lib/transport/rides';
import BottomNav, { type NavTab } from "./BottomNav";
import BottomSheet from "./BottomSheet";
import MapView from "./Map";
import RidePanel, { type RideCandidate } from "./RidePanel";
import SearchBar from "./SearchBar";
import { useTheme } from "./ThemeProvider";
import { getLineRoutes } from "@/lib/transport/bus";
import {
  getErrorMessage,
  useBusLinesQuery,
  useMetroScheduleQuery,
  useMetroStationsQuery,
  useMetroTrainsQuery,
  useBusRealtimeData,
  useActiveRoutesDetailsSWR,
} from "@/lib/transport/hooks";
import { transportSocketClient } from "@/lib/transport/websocket";
import type {
  BusRouteDetailsResponse,
  BusVehicle,
  MetroRealtimeMode,
  SearchSelection,
  SocketConnectionState,
} from "@/lib/transport/types";
import {
  parseActiveTrains,
  normalizeMetroRealtime,
  getMetroLinesGeoJSON,
  getMetroStationsGeoJSON,
  getMetroTrainsGeoJSON,
  type RawTrainArrival,
} from "@/lib/transport/metro-data";

const STOPS_EDGE_LAYER_ID = "bus-stops-edge-layer";
/** Zoom from which every stop of the open line is drawn. */
const STOPS_MIN_ZOOM = 14;
// Below the search bar, which floats over the top of the map.
const POPUP_TOP_MARGIN = 92;
const FLOATING_CARD = "glass-panel-dense fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 right-3 z-30 rounded-[1.5rem] text-foreground md:left-[472px] md:right-auto md:top-4 md:w-88 md:max-w-[calc(100vw-488px)] lg:left-[512px] lg:max-w-[calc(100vw-528px)]";

/**
 * Padding that keeps fitted content inside the visible map: beside the left column on wide
 * screens, between the search field and the bottom sheet (or BottomNav dock) on phones.
 */
function visibleMapPadding(focusedSheet: boolean) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const sheet = document.querySelector("#bottom-sheet > div")?.getBoundingClientRect();
  const sidebar = document.querySelector('[role="tablist"]')?.getBoundingClientRect();
  const search = document.querySelector("input[role=combobox]")?.closest(".fixed")?.getBoundingClientRect();
  const padding = vw >= 768
    ? {
      top: 48,
      right: 72,
      bottom: 48,
      left: (sheet && sheet.width > 0
        ? sheet.right
        : focusedSheet
          ? (vw >= 1024 ? 496 : 456)
          : (sidebar?.right ?? 80)) + 32,
    }
    : {
      top: (search?.bottom ?? 80) + 24,
      right: 40,
      // While a line is open the sheet rises to half the screen.
      bottom: !focusedSheet && (!sheet || sheet.height === 0)
        ? 100
        : Math.max(sheet ? vh - sheet.top : 0, focusedSheet ? vh * 0.5 : vh * 0.15) + 24,
      left: 40,
    };
  // Always leave a usable area; MapLibre refuses to fit into a negative box.
  if (vw - padding.left - padding.right < 160) padding.left = Math.max(24, vw - padding.right - 160);
  if (vh - padding.top - padding.bottom < 160) padding.bottom = Math.max(24, vh - padding.top - 160);
  return padding;
}

const JourneyPanel = lazy(() => import('./JourneyPanel'));

const TRANSIT_3D_LAYER_ID = "transit-3d-layer";
const BUS_MODE_EVENT = "antiwalk-bus-mode";
const subscribeBusMode = (notify: () => void) => {
  window.addEventListener(BUS_MODE_EVENT, notify);
  return () => window.removeEventListener(BUS_MODE_EVENT, notify);
};
const getServerBusMode = (): BusRenderMode => "auto";

// Flat icons stay in place (they keep the click target); in 3D mode they are fully transparent.
function setVehicleIconsHidden(map: maplibregl.Map, hidden: boolean) {
  if (!map.getLayer(VEHICLES_LAYER_ID)) return;
  map.setPaintProperty(VEHICLES_LAYER_ID, "icon-opacity", hidden ? 0 : ["case", ["==", ["get", "quality"], "fresh"], 1, 0.5]);
}

export default function TransitShell() {
  const queryClient = useQueryClient();
  // When the API is reachable again, refresh everything that may have failed meanwhile.
  useEffect(() => {
    const refresh = () => { void queryClient.invalidateQueries(); };
    window.addEventListener(BACKEND_BACK_EVENT, refresh);
    return () => window.removeEventListener(BACKEND_BACK_EVENT, refresh);
  }, [queryClient]);
  const { resolvedTheme } = useTheme();
  const visible = usePageVisible();
  const now = useVisibleClock();
  const [activeTab, setActiveTab] = useState<NavTab>("explore");
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [plannerMounted, setPlannerMounted] = useState(false);
  if (plannerOpen && !plannerMounted) setPlannerMounted(true);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [autoPlanKey, setAutoPlanKey] = useState(0);
  const [picking, setPicking] = useState<'origin' | 'destination' | null>(null);
  const [journey, setJourney] = useState<JourneyOption | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<number | null>(null);
  const [routeOverrides, setRouteOverrides] = useState<Record<string, number>>({});
  const closePlanner = useCallback(() => setPlannerOpen(false), []);
  // A bus the passenger said they are on, before the ride starts, and the ride this device shares.
  const [rideCandidate, setRideCandidate] = useState<RideCandidate | null>(null);
  const ownRide = useSyncExternalStore(subscribeOwnRide, readOwnRide, readOwnRideOnServer);
  const closeRideCandidate = useCallback(() => setRideCandidate(null), []);
  const canStartRideRef = useRef(false);
  useEffect(() => { canStartRideRef.current = !ownRide; }, [ownRide]);

  const [mapInstance, setMapInstance] = useState<maplibregl.Map | null>(null);

  useEffect(() => {
    console.log("[TransitShell] mapInstance changed:", mapInstance ? "DEFINED" : "NULL", "styleLoaded:", mapInstance?.isStyleLoaded());
  }, [mapInstance]);

  const [selectedStationCode, setSelectedStationCode] = useState<string | null>(null);
  const [selectedLines, setSelectedLines] = useState<string[]>([]);
  const [focusedLine, setFocusedLine] = useState<string | null>(null);
  const [lineDirections, setLineDirections] = useState<Record<string, number>>({});

  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const [allMetroTrains, setAllMetroTrains] = useState<RawTrainArrival[]>([]);
  const [socketState, setSocketState] =
    useState<SocketConnectionState>("idle");
  const [metroRealtimeMode, setMetroRealtimeMode] =
    useState<MetroRealtimeMode>("probing");

  const metroWatchdogRef = useRef<number | null>(null);
  const busPopupRef = useRef<{ popup: maplibregl.Popup; key: string } | null>(null);

  const stationsQuery = useMetroStationsQuery();
  const scheduleQuery = useMetroScheduleQuery();
  const linesQuery = useBusLinesQuery();

  const lineRoutesQueries = useQueries({
    queries: selectedLines.map((line) => ({
      queryKey: ["bus", "line-routes", line],
      queryFn: () => getLineRoutes(line),
      staleTime: 24 * 60 * 60 * 1000,
    })),
  });

  const activeRouteIds = useMemo(() => {
    return lineRoutesQueries
      .map((query, i) => routeOverrides[selectedLines[i]] ?? query.data?.routes?.[0]?.routeId)
      .filter((id): id is number => typeof id === "number");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLines, routeOverrides, lineRoutesQueries.map((q) => q.data?.routes?.[0]?.routeId).join(",")]);

  const {
    routesData,
    staleRoutes,
    loadingRoutes,
    errors: detailErrors,
    retry: retryRouteDetails,
  } = useActiveRoutesDetailsSWR(activeRouteIds);

  // Stable key because useQueries returns a fresh array reference every render.
  const lineRoutesDataKey = selectedLines
    .map((line, i) => routeOverrides[line] ?? lineRoutesQueries[i]?.data?.routes?.[0]?.routeId ?? "")
    .join(",");

  const activeBusRoutesData = useMemo(() => {
    const dataMap: Record<string, BusRouteDetailsResponse> = {};

    selectedLines.forEach((line, index) => {
      const routesQuery = lineRoutesQueries[index];
      const activeRouteId = routeOverrides[line] ?? routesQuery?.data?.routes?.[0]?.routeId;
      if (typeof activeRouteId !== "number") return;

      const details = routesData[activeRouteId];
      if (details) {
        dataMap[line] = details;
      }
    });

    return dataMap;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLines, lineRoutesDataKey, routesData, routeOverrides]);

  const {
    busVehiclesByTrip,
    isFallback: isSseFallback,
    statusByLine,
    updatesByLine,
  } = useBusRealtimeData(selectedLines, activeBusRoutesData);
  const busLastUpdate = focusedLine ? updatesByLine[focusedLine] || null : null;
  const busDataQuality = useMemo(() => {
    if (!focusedLine || !statusByLine[focusedLine]) return 'waiting';
    if (statusByLine[focusedLine] === 'unavailable') return 'unavailable';
    const vehicles = Object.values(busVehiclesByTrip).flat().filter(v => v.lineShortName === focusedLine);
    if (!vehicles.length) return 'empty';
    const qualities = vehicles.map(v => positionQuality(v, now));
    if (qualities.includes('fresh')) return qualities.every(q => q === 'fresh') ? 'fresh' : 'mixed';
    if (qualities.includes('stale')) return 'stale';
    if (qualities.includes('unknown')) return 'unknown';
    return 'expired';
  }, [focusedLine, statusByLine, busVehiclesByTrip, now]);

  useEffect(() => {
    setLineDirections((prev) => {
      let changed = false;
      const next = { ...prev };

      Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
        const directions = routeData.directions || [];
        if (directions.length === 0) return;

        const currentDirId = next[line];
        const isValid = directions.some((d) => d.directionId === currentDirId);

        if (!isValid) {
          next[line] = directions[0].directionId;
          changed = true;
        }
      });

      return changed ? next : prev;
    });
  }, [activeBusRoutesData]);

  const isBusLoading = useMemo(() => {
    const index = selectedLines.indexOf(focusedLine || '');
    const routeId = focusedLine ? activeBusRoutesData[focusedLine]?.route.routeId ?? routeOverrides[focusedLine] ?? lineRoutesQueries[index]?.data?.routes?.[0]?.routeId : undefined;
    return Boolean(lineRoutesQueries[index]?.isLoading || (routeId && loadingRoutes[routeId] && !routesData[routeId]));
  }, [selectedLines, focusedLine, activeBusRoutesData, routeOverrides, lineRoutesQueries, loadingRoutes, routesData]);

  const busError = useMemo(() => {
    const index = selectedLines.indexOf(focusedLine || '');
    const errQuery = lineRoutesQueries[index];
    if (errQuery?.error) {
      return getErrorMessage(errQuery.error);
    }
    const routeId = focusedLine ? activeBusRoutesData[focusedLine]?.route.routeId ?? routeOverrides[focusedLine] ?? errQuery?.data?.routes?.[0]?.routeId : undefined;
    const firstDetailError = routeId ? detailErrors[routeId] : null;
    if (firstDetailError) {
      return firstDetailError;
    }
    return null;
  }, [selectedLines, focusedLine, activeBusRoutesData, routeOverrides, lineRoutesQueries, detailErrors]);

  const selectedStation = selectedStationCode
    ? stationsQuery.data?.[selectedStationCode]
    : undefined;

  const metroTrainsQuery = useMetroTrainsQuery(
    selectedStationCode ?? undefined,
    selectedPlatform ?? undefined,
    visible && metroRealtimeMode === "polling" ? 20000 : false
  );

  const tripToDirectionMap = useMemo(() => {
    const mapping: Record<string, number> = {}; // key: "line:tripId" -> directionId

    Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
      routeData.trips.forEach((trip) => {
        mapping[`${line}:${trip.tripId}`] = trip.directionId;
      });
      routeData.directions.forEach((dir) => {
        mapping[`${line}:${dir.tripId}`] = dir.directionId;
      });
    });

    return mapping;
  }, [activeBusRoutesData]);

  // Route of each direction of every active line, as [lng, lat].
  const directionLines = useMemo(() => {
    const lines: Record<string, { directionId: number; line: LngLat[] }[]> = {};
    Object.entries(activeBusRoutesData).forEach(([line, routeData]) => {
      lines[line] = routeData.directions
        .filter((d) => (d.tripDetails?.coordinates.length ?? 0) >= 2)
        .map((d) => ({ directionId: d.directionId, line: d.tripDetails.coordinates.map(([lat, lng]) => [lng, lat] as LngLat) }));
    });
    return lines;
  }, [activeBusRoutesData]);

  // The provider sometimes keeps a bus on the trip it has just finished while it already
  // runs the way back. A bus far from its trip's route but right on the other direction's
  // route is shown in that direction. Computed when positions arrive, not every second.
  const vehicleDirections = useMemo(() => {
    const directions = new Map<string, number | undefined>();
    Object.entries(busVehiclesByTrip).forEach(([key, vehicles]) => {
      const lastColonIndex = key.lastIndexOf(":");
      const line = key.slice(0, lastColonIndex);
      const tripDirectionId = tripToDirectionMap[`${line}:${key.slice(lastColonIndex + 1)}`];
      const shapes = directionLines[line] ?? [];
      const own = shapes.find((s) => s.directionId === tripDirectionId);
      for (const vehicle of vehicles) {
        let directionId = tripDirectionId;
        const point: LngLat = [vehicle.lng, vehicle.lat];
        if (own && shapes.length > 1 && (locateOnLine(own.line, point)?.distance ?? 0) > 60) {
          const other = shapes.find((s) => s !== own && (locateOnLine(s.line, point)?.distance ?? Infinity) <= 25);
          if (other) directionId = other.directionId;
        }
        directions.set(`${key}:${vehicle.vehicleId}`, directionId);
      }
    });
    return directions;
  }, [busVehiclesByTrip, tripToDirectionMap, directionLines]);

  const filteredBusVehicles = useMemo(() => {
    const list: (BusVehicle & { lineShortName: string; tripId: string | number })[] = [];

    Object.entries(busVehiclesByTrip).forEach(([key, vehicles]) => {
      const lastColonIndex = key.lastIndexOf(":");
      const line = key.slice(0, lastColonIndex);
      const tripId = key.slice(lastColonIndex + 1);

      const selectedDirectionId = lineDirections[line] ?? 0;

      for (const vehicle of vehicles) {
        if (positionQuality(vehicle, now) === 'expired') continue;
        if (vehicleDirections.get(`${line}:${tripId}:${vehicle.vehicleId}`) === selectedDirectionId) list.push(vehicle);
      }
    });

    return list;
  }, [busVehiclesByTrip, lineDirections, vehicleDirections, now]);

  const routeLineFeatures = useMemo(
    () => createRouteLineFeatureCollection(activeBusRoutesData, lineDirections, staleRoutes),
    [activeBusRoutesData, lineDirections, staleRoutes]
  );
  const vehiclesRef = useRef(filteredBusVehicles);
  useEffect(() => { vehiclesRef.current = filteredBusVehicles; }, [filteredBusVehicles]);
  useEffect(() => {
    const active = busPopupRef.current;
    if (!active) return;
    const vehicle = filteredBusVehicles.find(v => `${v.lineShortName}:${v.vehicleId}` === active.key);
    if (!vehicle) { active.popup.remove(); busPopupRef.current = null; return; }
    active.popup.setHTML(vehiclePopup(vehicle, now, { canStartRide: !ownRide }));
  }, [filteredBusVehicles, now, ownRide]);

  // "Estou neste ônibus": the bus as the map shows it, on the trip of the direction it runs.
  const openRideCandidate = useCallback((key: string) => {
    const vehicle = vehiclesRef.current.find(v => `${v.lineShortName}:${v.vehicleId}` === key);
    if (!vehicle) return;
    const line = vehicle.lineShortName;
    const routeData = activeBusRoutesData[line];
    const directionId = lineDirections[line] ?? 0;
    const direction = routeData?.directions.find(d => d.directionId === directionId);
    // The bus's own trip when it runs this direction, else the direction's usual one.
    const trip = routeData?.trips.find(t => String(t.tripId) === String(vehicle.tripId) && t.directionId === directionId && t.tripDetails)
      ?? (direction?.tripDetails ? direction : null);
    if (!routeData || !trip) return;
    const shape = trip.tripDetails.coordinates.map(([lat, lng]) => [lng, lat] as LngLat);
    setActiveTab("explore");
    setRideCandidate({
      line, routeId: routeData.route.routeId, tripId: Number(trip.tripId), directionId,
      vehicleId: String(vehicle.vehicleId),
      headsign: trip.tripDetails.tripName || trip.tripDetails.stops.at(-1)?.name || (directionId === 0 ? "Ida" : "Volta"),
      color: routeData.route.color ?? "#F5A300", textColor: routeData.route.textColor ?? "#000000",
      stops: stopsAhead(shape, trip.tripDetails.stops, [vehicle.lng, vehicle.lat]),
    });
  }, [activeBusRoutesData, lineDirections]);
  const openRideCandidateRef = useRef(openRideCandidate);
  useEffect(() => { openRideCandidateRef.current = openRideCandidate; }, [openRideCandidate]);

  const routeStopsFeatures = useMemo(
    () => createStopsFeatureCollection(activeBusRoutesData, lineDirections),
    [activeBusRoutesData, lineDirections]
  );

  const busVehicleFeatures = useMemo(
    () => createVehicleFeatureCollection(filteredBusVehicles, activeBusRoutesData, now),
    [filteredBusVehicles, activeBusRoutesData, now]
  );

  const [throttledBusVehicleFeatures, setThrottledBusVehicleFeatures] = useState(busVehicleFeatures);
  const busMode = useSyncExternalStore(subscribeBusMode, readBusRenderMode, getServerBusMode);
  const changeBusMode = useCallback((mode: BusRenderMode) => {
    writeBusRenderMode(mode);
    window.dispatchEvent(new Event(BUS_MODE_EVENT));
  }, []);
  const [slow3D, setSlow3D] = useState(false);
  const capable3D = useSyncExternalStore(subscribeBusMode, () => resolveUses3D(busMode), () => false);
  const use3D = capable3D && !(busMode === "auto" && slow3D);
  const transit3DRef = useRef<Transit3DLayer | null>(null);

  // Where each bus is drawn right now, so a new position animates from there.
  // `along` is its progress on the drawn route, when it sits on it.
  const vehiclePositionsRef = useRef(new Map<string, { point: LngLat; heading: number; along?: number }>());
  const lastVehicleFrameRef = useRef<GeoJSON.FeatureCollection<GeoJSON.Point>>({ type: "FeatureCollection", features: [] });
  const stops3DRef = useRef<{ key: string; lng: number; lat: number; heading: number; name: string }[]>([]);
  const watchFrameRate = useRef(false);
  const toVehicles3D = useCallback((collection: GeoJSON.FeatureCollection<GeoJSON.Point>): Vehicle3D[] =>
    collection.features.map((feature) => {
      const line = String(feature.properties?.lineShortName ?? "");
      const routeData = activeBusRoutesData[line];
      const direction = routeData?.directions.find((d) => d.directionId === (lineDirections[line] ?? 0));
      return {
        key: `${line}:${feature.properties?.vehicleId}`,
        lng: feature.geometry.coordinates[0],
        lat: feature.geometry.coordinates[1],
        heading: Number(feature.properties?.heading ?? 0),
        color: String(feature.properties?.color ?? "#F5A300"),
        line,
        destination: direction?.tripDetails.tripName ?? routeData?.route.longName ?? "",
      };
    }), [activeBusRoutesData, lineDirections]);
  // Effects read the latest converter through a ref, so new route data does not restart them.
  const toVehicles3DRef = useRef(toVehicles3D);
  useEffect(() => { toVehicles3DRef.current = toVehicles3D; }, [toVehicles3D]);
  const lastUpdateTimeRef = useRef<number>(0);
  const nextUpdateTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const now = Date.now();
    const elapsed = now - lastUpdateTimeRef.current;
    const throttleInterval = 900;

    if (nextUpdateTimeoutRef.current) {
      window.clearTimeout(nextUpdateTimeoutRef.current);
      nextUpdateTimeoutRef.current = null;
    }

    if (elapsed >= throttleInterval) {
      setThrottledBusVehicleFeatures(busVehicleFeatures);
      lastUpdateTimeRef.current = now;
    } else {
      const remaining = throttleInterval - elapsed;
      nextUpdateTimeoutRef.current = window.setTimeout(() => {
        setThrottledBusVehicleFeatures(busVehicleFeatures);
        lastUpdateTimeRef.current = Date.now();
      }, remaining);
    }

    return () => {
      if (nextUpdateTimeoutRef.current) {
        window.clearTimeout(nextUpdateTimeoutRef.current);
      }
    };
  }, [busVehicleFeatures]);

  const activeMetroTrains = useMemo(() => {
    return parseActiveTrains(allMetroTrains.filter(t => t.fetchedAt && now - Date.parse(t.fetchedAt) <= 45000));
  }, [allMetroTrains, now]);

  const metroTrainsGeoJSON = useMemo(() => {
    return getMetroTrainsGeoJSON(activeMetroTrains);
  }, [activeMetroTrains]);

  const clearMetroWatchdog = useCallback(() => {
    if (metroWatchdogRef.current) {
      window.clearTimeout(metroWatchdogRef.current);
      metroWatchdogRef.current = null;
    }
  }, []);

  useEffect(() => {
    const unsubscribe = transportSocketClient.onConnectionStateChange((state) => {
      setSocketState(state);
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!selectedStation) {
      setSelectedPlatform(null);
      return;
    }

    const platforms = Object.keys(selectedStation.plataformas);
    if (platforms.length === 0) {
      setSelectedPlatform(null);
      return;
    }

    setSelectedPlatform((previous) => {
      if (previous && platforms.includes(previous)) {
        return previous;
      }
      return platforms[0] ?? null;
    });
  }, [selectedStation]);

  useEffect(() => {
    if (!visible) return;
    const handleGlobalMetroTrains = (payload: unknown) => {
      const data = (payload as { data?: unknown } | null)?.data;
      if (Array.isArray(data)) {
        setAllMetroTrains(normalizeMetroRealtime(data));
      }
    };

    transportSocketClient.subscribe("metro:trains", handleGlobalMetroTrains);

    return () => {
      transportSocketClient.unsubscribe("metro:trains", handleGlobalMetroTrains);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !selectedStationCode || !selectedPlatform) {
      clearMetroWatchdog();
      setMetroRealtimeMode("probing");
      return;
    }

    setMetroRealtimeMode("probing");

    const scheduleFallbackToPolling = (waitMs: number) => {
      clearMetroWatchdog();
      metroWatchdogRef.current = window.setTimeout(() => {
        setMetroRealtimeMode("polling");
      }, waitMs);
    };

    scheduleFallbackToPolling(15000);

    const handleMetroRealtimeSignal = (payload: unknown) => {
      setMetroRealtimeMode("ws");
      scheduleFallbackToPolling(25000);
      const data = (payload as { data?: unknown } | null)?.data;
      if (Array.isArray(data)) {
        setAllMetroTrains(normalizeMetroRealtime(data));
      }
      queryClient.invalidateQueries({
        queryKey: ["metro", "trains", selectedStationCode, selectedPlatform],
      });
    };

    transportSocketClient.subscribe("metro:trains", handleMetroRealtimeSignal);

    return () => {
      transportSocketClient.unsubscribe("metro:trains", handleMetroRealtimeSignal);
      clearMetroWatchdog();
    };
  }, [
    clearMetroWatchdog,
    queryClient,
    selectedPlatform,
    selectedStationCode,
    visible,
  ]);

  useEffect(() => {
    if (!mapInstance) return;

    const drawLayers = () => {
      if (!mapInstance.getStyle()) return;

      safelyRunMapOperation("draw-bus-route-layers", () => {
        upsertGeoJsonSource(mapInstance, ROUTE_SOURCE_ID, routeLineFeatures);
        upsertGeoJsonSource(mapInstance, STOPS_SOURCE_ID, routeStopsFeatures);

        if (!mapInstance.getLayer(ROUTE_LAYER_ID)) {
          mapInstance.addLayer({
            id: ROUTE_LAYER_ID,
            type: "line",
            source: ROUTE_SOURCE_ID,
            paint: {
              "line-color": ["get", "color"],
              "line-width": 4,
              "line-opacity": [
                "case",
                ["get", "isStale"],
                0.4,
                0.85
              ],
            },
          });
        } else {
          mapInstance.setPaintProperty(ROUTE_LAYER_ID, "line-color", ["get", "color"]);
          mapInstance.setPaintProperty(ROUTE_LAYER_ID, "line-opacity", [
            "case",
            ["get", "isStale"],
            0.4,
            0.85
          ]);
        }

        // Terminals are always shown; the stops in between appear only once the map is close
        // enough for them to mean something, like transit apps do.
        if (!mapInstance.getLayer(STOPS_EDGE_LAYER_ID)) {
          mapInstance.addLayer({
            id: STOPS_EDGE_LAYER_ID,
            type: "circle",
            source: STOPS_SOURCE_ID,
            filter: ["==", ["get", "isEdge"], true],
            maxzoom: STOPS_MIN_ZOOM,
            paint: {
              "circle-radius": 5,
              "circle-color": ["get", "color"],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
        if (mapInstance.getLayer(STOPS_LAYER_ID) && mapInstance.getLayer(STOPS_LAYER_ID)?.minzoom !== STOPS_MIN_ZOOM) {
          mapInstance.removeLayer(STOPS_LAYER_ID);
        }
        if (!mapInstance.getLayer(STOPS_LAYER_ID)) {
          mapInstance.addLayer({
            id: STOPS_LAYER_ID,
            type: "circle",
            source: STOPS_SOURCE_ID,
            minzoom: STOPS_MIN_ZOOM,
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["zoom"], STOPS_MIN_ZOOM, ["case", ["get", "isEdge"], 5, 2.5], 17, ["case", ["get", "isEdge"], 6.5, 5]],
              "circle-color": ["case", ["get", "isEdge"], ["get", "color"], "#ffffff"],
              "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], STOPS_MIN_ZOOM, 1.5, 17, 2],
              "circle-stroke-color": ["case", ["get", "isEdge"], "#ffffff", ["get", "color"]],
            },
          });
        } else {
          mapInstance.setPaintProperty(STOPS_LAYER_ID, "circle-stroke-color", ["case", ["get", "isEdge"], "#ffffff", ["get", "color"]]);
        }
      });
    };

    if (mapInstance.getStyle()) {
      drawLayers();
    }

    mapInstance.on("style.load", drawLayers);

    return () => {
      mapInstance.off("style.load", drawLayers);
    };
  }, [mapInstance, routeLineFeatures, routeStopsFeatures]);

  // Bring the chosen stop into view and highlight it.
  const flownToStop = useRef<number | null>(null);
  const selectedStopIdRef = useRef(selectedStopId);
  useEffect(() => { selectedStopIdRef.current = selectedStopId; }, [selectedStopId]);
  useEffect(() => {
    if (!mapInstance) return;
    const selected: ExpressionSpecification = ["==", ["to-number", ["get", "stopId"]], selectedStopId ?? -1];
    if (mapInstance.getLayer(STOPS_LAYER_ID)) {
      mapInstance.setPaintProperty(STOPS_LAYER_ID, "circle-radius", ["interpolate", ["linear"], ["zoom"], STOPS_MIN_ZOOM, ["case", selected, 7, ["get", "isEdge"], 5, 2.5], 17, ["case", selected, 9, ["get", "isEdge"], 6.5, 5]]);
      mapInstance.setPaintProperty(STOPS_LAYER_ID, "circle-color", ["case", selected, "#F5A300", ["get", "isEdge"], ["get", "color"], "#ffffff"]);
    }
    if (selectedStopId == null) { flownToStop.current = null; return; }
    if (flownToStop.current === selectedStopId) return;
    const stop = routeStopsFeatures.features.find((f) => Number(f.properties?.stopId) === selectedStopId);
    if (!stop) return;
    flownToStop.current = selectedStopId;
    // Shift the target so it lands in the middle of the visible area, without changing the map's padding.
    const pad = visibleMapPadding(true);
    mapInstance.easeTo({
      center: stop.geometry.coordinates as [number, number],
      zoom: Math.max(mapInstance.getZoom(), 15.5),
      offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600,
    });
  }, [mapInstance, selectedStopId, routeStopsFeatures]);

  useEffect(() => {
    if (!mapInstance || !focusedLine || journey || selectedStopIdRef.current != null) return;

    const routeData = activeBusRoutesData[focusedLine];
    if (!routeData) return;

    const selectedDirectionId = lineDirections[focusedLine] ?? 0;
    const direction = routeData.directions.find(
      (d) => d.directionId === selectedDirectionId
    );
    if (!direction || !direction.tripDetails) return;

    const coordinates = direction.tripDetails.coordinates.map(([lat, lng]) =>
      latLngToLngLat(lat, lng)
    );
    if (coordinates.length === 0) return;

    const bounds = coordinates.reduce(
      (acc, coord) => acc.extend(coord as [number, number]),
      new maplibregl.LngLatBounds(
        coordinates[0] as [number, number],
        coordinates[0] as [number, number]
      )
    );

    mapInstance.fitBounds(bounds, {
      padding: visibleMapPadding(true),
      maxZoom: 14,
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700,
    });
  }, [mapInstance, focusedLine, activeBusRoutesData, lineDirections, journey]);

  useEffect(() => {
    if (!mapInstance) return;

    const drawLayers = () => {
      if (!mapInstance.getStyle()) return;

      safelyRunMapOperation("draw-metro-base-layers", () => {
        const linesGeoJSON = getMetroLinesGeoJSON();
        upsertGeoJsonSource(mapInstance, "metro-lines-source", linesGeoJSON);

        if (!mapInstance.getLayer("metro-lines-layer")) {
          mapInstance.addLayer({
            id: "metro-lines-layer",
            type: "line",
            source: "metro-lines-source",
            paint: {
              "line-color": ["get", "lineColor"],
              "line-width": [
                "interpolate",
                ["exponential", 1.5],
                ["zoom"],
                10, 2,
                14, 4.5,
                18, 7.5
              ],
              "line-opacity": 0.75
            },
            layout: {
              "line-join": "round",
              "line-cap": "round"
            }
          });
        } else {
          mapInstance.setPaintProperty(
            "metro-lines-layer",
            "line-opacity",
            0.75
          );
        }

        const stationsGeoJSON = getMetroStationsGeoJSON();
        upsertGeoJsonSource(mapInstance, "metro-stations-source", stationsGeoJSON);

        if (!mapInstance.getLayer("metro-stations-layer")) {
          mapInstance.addLayer({
            id: "metro-stations-layer",
            type: "circle",
            source: "metro-stations-source",
            paint: {
              "circle-radius": [
                "interpolate",
                ["exponential", 1.5],
                ["zoom"],
                10, 3,
                14, 5.5,
                18, 8
              ],
              "circle-color": "#ffffff",
              "circle-stroke-width": [
                "interpolate",
                ["exponential", 1.5],
                ["zoom"],
                10, 1.5,
                14, 2.5,
                18, 3.5
              ],
              "circle-stroke-color": [
                "match",
                ["get", "linha"],
                "Ceilândia", "#ff6b09",
                "Samambaia", "#00b074",
                "#8C8273"
              ],
              "circle-opacity": 1.0,
              "circle-stroke-opacity": 1.0
            }
          });
        } else {
          mapInstance.setPaintProperty(
            "metro-stations-layer",
            "circle-opacity",
            1.0
          );
          mapInstance.setPaintProperty(
            "metro-stations-layer",
            "circle-stroke-opacity",
            1.0
          );
        }

        if (!mapInstance.getLayer("metro-stations-text-layer")) {
          mapInstance.addLayer({
            id: "metro-stations-text-layer",
            type: "symbol",
            source: "metro-stations-source",
            minzoom: 12.5,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 11,
              "text-offset": [0, 1.2],
              "text-anchor": "top"
            },
            paint: {
              "text-color": resolvedTheme === "dark" ? "#EFE9DC" : "#141414",
              "text-halo-color": resolvedTheme === "dark" ? "#000000" : "#ffffff",
              "text-halo-width": 1.5
            }
          });
        } else {
          mapInstance.setPaintProperty(
            "metro-stations-text-layer",
            "text-color",
            resolvedTheme === "dark" ? "#EFE9DC" : "#141414"
          );
          mapInstance.setPaintProperty(
            "metro-stations-text-layer",
            "text-halo-color",
            resolvedTheme === "dark" ? "#000000" : "#ffffff"
          );
        }
      });
    };

    if (mapInstance.getStyle()) {
      drawLayers();
    }

    mapInstance.on("style.load", drawLayers);

    return () => {
      mapInstance.off("style.load", drawLayers);
    };
  }, [mapInstance, resolvedTheme]);

  useEffect(() => {
    if (!mapInstance) return;

    const drawLayers = () => {
      if (!mapInstance.getStyle()) return;

      safelyRunMapOperation("draw-metro-trains", () => {
        upsertGeoJsonSource(mapInstance, "metro-trains-source", metroTrainsGeoJSON);

        if (!mapInstance.getLayer("metro-trains-layer")) {
          mapInstance.addLayer({
            id: "metro-trains-layer",
            type: "circle",
            source: "metro-trains-source",
            paint: {
              "circle-radius": [
                "interpolate",
                ["exponential", 1.5],
                ["zoom"],
                10, 4.5,
                14, 7,
                18, 9
              ],
              "circle-color": [
                "match",
                ["get", "linha"],
                "Ceilândia", "#ff6b09",
                "Samambaia", "#00b074",
                "#8C8273"
              ],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff"
            }
          });
        }

        if (!mapInstance.getLayer("metro-trains-text-layer")) {
          mapInstance.addLayer({
            id: "metro-trains-text-layer",
            type: "symbol",
            source: "metro-trains-source",
            layout: {
              "text-field": ["get", "id"],
              "text-font": ["Noto Sans Medium"],
              "text-size": 9,
              "text-anchor": "center"
            },
            paint: {
              "text-color": "#ffffff",
              "text-halo-color": "#000000",
              "text-halo-width": 0.5
            }
          });
        }
      });
    };

    if (mapInstance.getStyle()) {
      drawLayers();
    }

    mapInstance.on("style.load", drawLayers);

    return () => {
      mapInstance.off("style.load", drawLayers);
    };
  }, [mapInstance, metroTrainsGeoJSON]);

  useEffect(() => {
    if (!mapInstance) return;

    const drawLayers = () => {
      if (!mapInstance.getStyle()) return;

      safelyRunMapOperation("draw-bus-vehicle-layer", () => {
        upsertGeoJsonSource(mapInstance, VEHICLES_SOURCE_ID, lastVehicleFrameRef.current);

        // Layers from older versions of this view.
        const existing = mapInstance.getLayer(VEHICLES_LAYER_ID);
        if (existing && existing.type !== "symbol") mapInstance.removeLayer(VEHICLES_LAYER_ID);
        if (mapInstance.getLayer("bus-vehicles-direction-layer")) mapInstance.removeLayer("bus-vehicles-direction-layer");

        if (!mapInstance.getLayer(VEHICLES_LAYER_ID)) {
          mapInstance.addLayer({
            id: VEHICLES_LAYER_ID,
            type: "symbol",
            source: VEHICLES_SOURCE_ID,
            layout: {
              "icon-image": ["get", "icon"],
              "icon-rotate": ["to-number", ["get", "heading"], 0],
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              // Large enough to find from afar, growing a little as the map zooms in.
              "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.9, 14, 1, 17, 1.4],
            },
            paint: {
              "icon-opacity": ["case", ["==", ["get", "quality"], "fresh"], 1, 0.5],
            },
          });
        }

        if (!mapInstance.getLayer("bus-vehicles-text-layer")) {
          mapInstance.addLayer({
            id: "bus-vehicles-text-layer",
            type: "symbol",
            source: VEHICLES_SOURCE_ID,
            layout: {
              "text-field": ["get", "lineShortName"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 10.5,
              "text-offset": [0, -1.6],
              "text-anchor": "bottom"
            },
            paint: {
              "text-color": "#141414",
              "text-halo-color": "#F6F2E9",
              "text-halo-width": 2
            }
          });
        }
      });
    };

    if (mapInstance.getStyle()) {
      drawLayers();
    }

    mapInstance.on("style.load", drawLayers);

    return () => {
      mapInstance.off("style.load", drawLayers);
    };
  }, [mapInstance]);

  // Slide each bus from where it is drawn to its new position, along the route when possible.
  useEffect(() => {
    if (!mapInstance) return;
    const routes = new Map<string, LngLat[]>();
    for (const feature of routeLineFeatures.features) {
      routes.set(String(feature.properties?.lineShortName), feature.geometry.coordinates as LngLat[]);
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const shown = vehiclePositionsRef.current;
    const plans = throttledBusVehicleFeatures.features.map((feature) => {
      const key = `${feature.properties?.lineShortName}:${feature.properties?.vehicleId}`;
      const line = routes.get(String(feature.properties?.lineShortName));
      const previous = shown.get(key);
      // GPS drifts sideways and its heading is often off, so a bus near its route is drawn
      // on it, facing the way the route runs. Far from it (garage, detour) it stays as reported.
      const snap = line ? snapToRoute(line, feature.geometry.coordinates as LngLat, { previousAlong: previous?.along }) : null;
      let target = snap?.point ?? (feature.geometry.coordinates as LngLat);
      let finalHeading = snap?.heading ?? Number(feature.properties?.heading ?? 0);
      let along = snap?.along;
      // A fix slightly behind where the bus is drawn is GPS jitter: hold it rather than turn back.
      if (snap && previous?.along !== undefined && snap.along < previous.along && previous.along - snap.along < 50) {
        target = previous.point;
        finalHeading = previous.heading;
        along = previous.along;
      }
      // New buses and long jumps appear in place instead of sweeping across the map.
      const path = !previous || reduceMotion || distanceMeters(previous.point, target) > 1500
        ? [target]
        : pathBetween(line, previous.point, target);
      return { key, feature, path, startHeading: previous?.heading, finalHeading, along };
    });

    const frame = (k: number): GeoJSON.FeatureCollection<GeoJSON.Point> => {
      const next = new Map<string, { point: LngLat; heading: number; along?: number }>();
      const features = plans.map(({ key, feature, path, startHeading, finalHeading, along }) => {
        const at = pointAlong(path, k);
        const heading = k >= 1 ? finalHeading : at.heading ?? startHeading ?? finalHeading;
        next.set(key, { point: at.point, heading, along });
        return {
          ...feature,
          geometry: { type: "Point" as const, coordinates: at.point },
          properties: { ...feature.properties, heading, icon: busIconId(String(feature.properties?.color ?? "#F5A300")) },
        };
      });
      vehiclePositionsRef.current = next;
      const popup = busPopupRef.current;
      const drawn = popup && next.get(popup.key);
      if (drawn) popup.popup.setLngLat(drawn.point);
      const collection = { type: "FeatureCollection" as const, features };
      lastVehicleFrameRef.current = collection;
      return collection;
    };

    const draw = (k: number) => {
      const source = mapInstance.getSource(VEHICLES_SOURCE_ID) as GeoJSONSource | undefined;
      const data = frame(k);
      source?.setData(data);
      transit3DRef.current?.setVehicles(toVehicles3DRef.current(data));
    };

    const duration = 1600;
    const moving = plans.some((plan) => plan.path.length > 1);
    if (!moving) {
      draw(1);
      return;
    }
    const startedAt = performance.now();
    let handle = 0;
    let frames = 0;
    const step = (time: number) => {
      const k = Math.min(1, (time - startedAt) / duration);
      draw(easeOut(k));
      frames++;
      if (k < 1) {
        handle = requestAnimationFrame(step);
      } else if (watchFrameRate.current && frames < (duration / 1000) * 22) {
        // Fewer than ~22 frames per second while the map was moving: fall back to icons for good.
        markSlow3D();
        setSlow3D(true);
      }
    };
    handle = requestAnimationFrame(step);
    return () => cancelAnimationFrame(handle);
  }, [mapInstance, throttledBusVehicleFeatures, routeLineFeatures]);

  // 3D layer: loaded on demand, re-added when the style changes (theme switch).
  useEffect(() => {
    watchFrameRate.current = use3D && busMode === "auto";
    if (!mapInstance || !use3D) return;
    let cancelled = false;
    let layer: Transit3DLayer | null = null;
    const attach = () => {
      if (!layer || !mapInstance.getStyle() || mapInstance.getLayer(TRANSIT_3D_LAYER_ID)) return;
      // Added on top: inserted between symbol layers, three.js leaves GL state the map's next passes do not expect.
      mapInstance.addLayer(layer);
      setVehicleIconsHidden(mapInstance, true);
    };
    import("@/lib/map/transit-3d-layer").then(({ createTransit3DLayer }) => {
      if (cancelled) return;
      layer = createTransit3DLayer(TRANSIT_3D_LAYER_ID);
      transit3DRef.current = layer;
      attach();
      layer.setVehicles(toVehicles3DRef.current(lastVehicleFrameRef.current));
      layer.setStops(stops3DRef.current);
    });
    mapInstance.on("style.load", attach);
    // Tilting is what shows the models in 3D; it stays off in light mode.
    mapInstance.dragRotate.enable();
    mapInstance.touchZoomRotate.enableRotation();
    mapInstance.touchPitch.enable();
    if (mapInstance.getPitch() < 30) mapInstance.easeTo({ pitch: 45, duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600 });
    return () => {
      cancelled = true;
      mapInstance.dragRotate.disable();
      mapInstance.touchPitch.disable();
      mapInstance.easeTo({ pitch: 0, bearing: 0, duration: 0 });
      mapInstance.off("style.load", attach);
      transit3DRef.current = null;
      if (mapInstance.getLayer(TRANSIT_3D_LAYER_ID)) mapInstance.removeLayer(TRANSIT_3D_LAYER_ID);
      setVehicleIconsHidden(mapInstance, false);
    };
  }, [mapInstance, use3D, busMode]);

  // Stops for the 3D layer, oriented by the route's direction at each stop.
  useEffect(() => {
    const routes = new Map<string, LngLat[]>();
    for (const feature of routeLineFeatures.features) routes.set(String(feature.properties?.lineShortName), feature.geometry.coordinates as LngLat[]);
    stops3DRef.current = routeStopsFeatures.features.map((feature, index) => {
      const point = feature.geometry.coordinates as LngLat;
      const line = routes.get(String(feature.properties?.lineShortName));
      const at = line ? locateOnLine(line, point) : null;
      const heading = line && at ? bearing(line[at.index], line[at.index + 1]) : 0;
      return { key: `${feature.properties?.lineShortName}:${feature.properties?.stopId}:${index}`, lng: point[0], lat: point[1], heading, name: String(feature.properties?.name ?? "Parada") };
    });
    transit3DRef.current?.setStops(stops3DRef.current);
  }, [routeStopsFeatures, routeLineFeatures]);

  useEffect(() => {
    if (!mapInstance) return;

    const handleStationClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (picking) return;
      const feature = e.features?.[0];
      if (feature) {
        const { code } = feature.properties;
        setSelectedStationCode(code);
        setFocusedLine(null);
        setSelectedPlatform("1");
        setActiveTab("explore");
      }
    };

    const handleStopClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (picking) return;
      const feature = e.features?.[0];
      if (feature) {
        const { name, stopId, lineShortName } = feature.properties;
        setFocusedLine(lineShortName);
        setSelectedStopId(Number(stopId));
        setActiveTab("explore");
        new maplibregl.Popup({ closeButton: false })
          .setLngLat(e.lngLat)
          .setText(String(name))
          .addTo(mapInstance);
      }
    };

    const handleBusVehicleClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (picking) return;
      const feature = e.features?.[0];
      if (feature) {
        const key = `${feature.properties.lineShortName}:${feature.properties.vehicleId}`;
        const vehicle = vehiclesRef.current.find(v => `${v.lineShortName}:${v.vehicleId}` === key);
        if (!vehicle) return;
        busPopupRef.current?.popup.remove();
        const popup = new maplibregl.Popup().setLngLat(e.lngLat)
          .setHTML(vehiclePopup(vehicle, Date.now(), { canStartRide: canStartRideRef.current })).addTo(mapInstance);
        busPopupRef.current = { popup, key };
        popup.on('close', () => { if (busPopupRef.current?.popup === popup) busPopupRef.current = null; });
        // A popup opened near the top would sit under the search bar: move the map down to show it.
        const top = popup.getElement()?.getBoundingClientRect().top;
        if (top !== undefined && top < POPUP_TOP_MARGIN) mapInstance.panBy([0, top - POPUP_TOP_MARGIN], { duration: 300 });
        // The popup's content is replaced as the bus moves, so its container listens.
        popup.getElement()?.addEventListener('click', (event) => {
          if (!(event.target instanceof Element) || !event.target.closest(`[${START_RIDE_ATTRIBUTE}]`)) return;
          openRideCandidateRef.current(key);
          popup.remove();
        });
      }
    };

    const handleMetroTrainClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (picking) return;
      const feature = e.features?.[0];
      if (feature) {
        const { id, linha, sentido, destino_final, minutesToArrival } = feature.properties;
        const minutes = Number(minutesToArrival);
        const hasMinutes = minutesToArrival != null && minutesToArrival !== "" && Number.isFinite(minutes);
        const etaBadge = hasMinutes && minutes === 0
          ? `<span class="inline-flex items-center gap-1.5 rounded-full bg-cta/25 px-2.5 py-0.5 text-[11px] font-semibold text-foreground"><span class="h-1.5 w-1.5 rounded-full bg-cta" aria-hidden="true"></span>Na estação</span>`
          : hasMinutes
            ? `<span class="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-foreground dark:bg-white/12">Chega em ${escapeHtml(minutes)} min</span>`
            : `<span class="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12">Previsão indisponível</span>`;

        new maplibregl.Popup({ closeButton: false })
          .setLngLat(e.lngLat)
          .setHTML(`
            <div class="min-w-[216px] max-w-[260px] p-1 text-foreground">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="text-sm font-bold leading-tight tabular-nums">Trem ${escapeHtml(id)}</div>
                <span class="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12">${escapeHtml(linha)}</span>
              </div>
              <div class="mt-2 space-y-1 rounded-xl bg-foreground/[0.06] px-2.5 py-2 text-xs dark:bg-white/[0.08]">
                <div><span class="text-foreground/75">Sentido:</span> <span class="font-medium text-foreground">${escapeHtml(sentido)}</span></div>
                <div><span class="text-foreground/75">Destino:</span> <span class="font-medium text-foreground">${escapeHtml(destino_final)}</span></div>
              </div>
              <div class="mt-2 flex items-center justify-between gap-2">${etaBadge}</div>
              <div class="mt-1.5 text-[11px] text-foreground/75">Posição estimada pela previsão de chegada.</div>
            </div>
          `)
          .addTo(mapInstance);
      }
    };

    mapInstance.on("click", "metro-stations-layer", handleStationClick);
    mapInstance.on("click", "bus-stops-layer", handleStopClick);
    mapInstance.on("click", "bus-vehicles-layer", handleBusVehicleClick);
    mapInstance.on("click", "metro-trains-layer", handleMetroTrainClick);

    const interactiveLayers = ["metro-stations-layer", "bus-stops-layer", "bus-vehicles-layer", "metro-trains-layer"];

    const handleMouseEnter = () => {
      mapInstance.getCanvas().style.cursor = "pointer";
    };

    const handleMouseLeave = () => {
      mapInstance.getCanvas().style.cursor = "";
    };

    interactiveLayers.forEach(layer => {
      mapInstance.on("mouseenter", layer, handleMouseEnter);
      mapInstance.on("mouseleave", layer, handleMouseLeave);
    });

    return () => {
      mapInstance.off("click", "metro-stations-layer", handleStationClick);
      mapInstance.off("click", "bus-stops-layer", handleStopClick);
      mapInstance.off("click", "bus-vehicles-layer", handleBusVehicleClick);
      mapInstance.off("click", "metro-trains-layer", handleMetroTrainClick);

      interactiveLayers.forEach(layer => {
        mapInstance.off("mouseenter", layer, handleMouseEnter);
        mapInstance.off("mouseleave", layer, handleMouseLeave);
      });
    };
  }, [mapInstance, setSelectedStationCode, setFocusedLine, setSelectedPlatform, picking]);

  useEffect(() => {
    return () => {
      clearMetroWatchdog();
    };
  }, [clearMetroWatchdog]);

  const handleResultSelect = useCallback((result: SearchSelection) => {
    // A stop chosen on a previous line does not carry over.
    setSelectedStopId(null);
    setNearbyOpen(false);
    setActiveTab("explore");
    if (result.type === "station") {
      setSelectedStationCode(result.stationCode);
      setFocusedLine(null);
      setSelectedPlatform("1");
    } else if (result.type === "line") {
      setSelectedLines((prev) => {
        if (prev.includes(result.shortName)) return prev;
        return [...prev, result.shortName];
      });
      setFocusedLine(result.shortName);
      setLineDirections((prev) => {
        if (prev[result.shortName] !== undefined) return prev;
        return { ...prev, [result.shortName]: 0 };
      });
    }
  }, []);

  const handleRemoveLine = useCallback((line: string) => {
    setSelectedLines((prev) => prev.filter((l) => l !== line));
    setLineDirections((prev) => {
      const next = { ...prev };
      delete next[line];
      return next;
    });
    setFocusedLine((prev) => {
      if (prev === line) {
        const remaining = selectedLines.filter((l) => l !== line);
        return remaining.length > 0 ? remaining[remaining.length - 1] : null;
      }
      return prev;
    });
  }, [selectedLines]);

  // Open what a shared link points to, once.
  const linkApplied = useRef(false);
  useEffect(() => {
    if (linkApplied.current) return;
    linkApplied.current = true;
    const target = readLinkTarget(window.location.search);
    // App shortcut "Traçar rota".
    if (new URLSearchParams(window.location.search).get("rota") === "1") setPlannerOpen(true);
    const ride = readOwnRide();
    if (target.line) {
      handleResultSelect(lineSelection(target.line));
      if (target.direction !== undefined) setLineDirections((prev) => ({ ...prev, [target.line!]: target.direction! }));
    } else if (target.station) {
      handleResultSelect(stationSelection(target.station));
    } else if (ride) {
      // Back in the app during a shared ride: show the line of the bus being followed.
      handleResultSelect(lineSelection(ride.line));
      setLineDirections((prev) => ({ ...prev, [ride.line]: ride.directionId }));
    }
  }, [handleResultSelect]);

  // Keep the address in step with the view, so it can be bookmarked or shared.
  useEffect(() => {
    if (!linkApplied.current) return;
    const query = writeLinkTarget(focusedLine
      ? { line: focusedLine, direction: lineDirections[focusedLine] ?? 0 }
      : { station: selectedStationCode ?? undefined });
    const next = `${window.location.pathname}${query}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", next);
  }, [focusedLine, selectedStationCode, lineDirections]);

  const favorites = useSyncExternalStore(subscribeFavorites, readFavorites, readFavoritesOnServer);

  // From "Perto de você": open a line already pointed at the stop the person is near.
  const openLineAtStop = useCallback((line: string, stopId?: number) => {
    handleResultSelect(lineSelection(line));
    setSelectedStopId(stopId ?? null);
  }, [handleResultSelect]);
  const openStation = useCallback((code: string, name: string) => {
    handleResultSelect(stationSelection(code, name));
  }, [handleResultSelect]);

  const shareCurrentView = useCallback(async (): Promise<"shared" | "copied" | "failed"> => {
    const url = window.location.href;
    const title = document.title;
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
        return "shared";
      }
      await navigator.clipboard.writeText(url);
      return "copied";
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return "shared";
      return "failed";
    }
  }, []);

  const metroError = useMemo(() => {
    if (!selectedStationCode) {
      return null;
    }

    if (metroTrainsQuery.error) {
      return getErrorMessage(metroTrainsQuery.error);
    }
    if (metroTrainsQuery.data?.fetchedAt && now - Date.parse(metroTrainsQuery.data.fetchedAt) > 45000) return 'Previsões antigas. Aguardando uma atualização.';

    return null;
  }, [metroTrainsQuery.error, metroTrainsQuery.data, selectedStationCode, now]);

  useEffect(() => {
    if (!mapInstance || !picking) return;
    const pick = (event: maplibregl.MapMouseEvent) => {
      const place: Place = { name: picking === 'origin' ? 'Origem escolhida no mapa' : 'Destino escolhido no mapa', lat: event.lngLat.lat, lng: event.lngLat.lng };
      if (picking === 'origin') setOrigin(place); else setDestination(place);
      setPicking(null); setPlannerOpen(true);
    };
    mapInstance.getCanvas().style.cursor = 'crosshair';
    mapInstance.on('click', pick);
    return () => { mapInstance.off('click', pick); mapInstance.getCanvas().style.cursor = ''; };
  }, [mapInstance, picking]);

  useEffect(() => {
    if (!mapInstance || !journey) return;
    const draw = () => {
      mapInstance.off('idle', draw);
      // A mudança de enquadramento pode carregar novos blocos do mapa antes de desenhar o percurso.
      if (!mapInstance.isStyleLoaded()) {
        mapInstance.once('idle', draw);
        return;
      }
      const features: GeoJSON.Feature<GeoJSON.LineString>[] = journey.legs.filter(l => l.path.length >= 2).map(l => ({
        type: 'Feature', geometry: { type: 'LineString', coordinates: l.path }, properties: { mode: l.mode }
      }));
      upsertGeoJsonSource(mapInstance, 'journey-source', { type: 'FeatureCollection', features });
      if (!mapInstance.getLayer('journey-layer')) mapInstance.addLayer({ id: 'journey-layer', type: 'line', source: 'journey-source',
        paint: { 'line-width': 5, 'line-opacity': 0.9, 'line-color': ['match', ['get', 'mode'], 'walk', '#8C8273', 'metro', '#16a34a', '#F5A300'] } });
    };
    draw(); mapInstance.on('style.load', draw);
    return () => { mapInstance.off('style.load', draw); mapInstance.off('idle', draw); if (mapInstance.getLayer('journey-layer')) mapInstance.removeLayer('journey-layer'); if (mapInstance.getSource('journey-source')) mapInstance.removeSource('journey-source'); };
  }, [mapInstance, journey]);

  const selectJourney = useCallback((option: JourneyOption) => {
    setJourney(option); setPlannerOpen(false); setNearbyOpen(false); setActiveTab("explore");
    const buses = option.legs.filter(l => l.mode === 'bus');
    setSelectedLines([...new Set(buses.map(l => l.line!))]);
    setRouteOverrides(Object.fromEntries(buses.map(l => [l.line!, Number(l.routeId)])));
    setLineDirections(Object.fromEntries(buses.map(l => [l.line!, l.directionId ?? 0])));
    setFocusedLine(buses[0]?.line || null);
    const metro = option.legs.find(l => l.mode === 'metro');
    if (metro?.from.id?.startsWith('metro:')) setSelectedStationCode(metro.from.id.split(':')[1]);
    const points = option.legs.flatMap(l => l.path);
    if (points.length && mapInstance) {
      const bounds = new maplibregl.LngLatBounds(points[0], points[0]);
      points.forEach(p => bounds.extend(p));
      mapInstance.fitBounds(bounds, { padding: visibleMapPadding(true), maxZoom: 15,
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600 });
    }
  }, [mapInstance]);

  const handleSelectNavTab = useCallback((tab: NavTab) => {
    setPlannerOpen(false);
    setPicking(null);
    setNearbyOpen(false);
    setActiveTab((prev) => (prev === tab && tab !== "explore" ? "explore" : tab));
  }, []);

  const desktopDrawerOpen =
    plannerOpen ||
    activeTab !== "explore" ||
    nearbyOpen ||
    focusedLine !== null ||
    Boolean(selectedStationCode);

  return (
    <main
      data-drawer-open={desktopDrawerOpen ? "true" : undefined}
      className="relative w-full h-dvh overflow-hidden bg-background"
    >
      <a
        href="#bottom-sheet"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-foreground focus:rounded-lg"
      >
        Pular para o conteúdo principal
      </a>

      <div className="absolute inset-0 z-0">
        <MapView onMapReady={setMapInstance} />
      </div>

      <div className={plannerOpen ? "invisible pointer-events-none" : undefined} aria-hidden={plannerOpen}>
        <SearchBar
          lines={linesQuery.data?.lines ?? []}
          stations={stationsQuery.data}
          isLoading={linesQuery.isLoading || stationsQuery.isLoading}
          onSelectResult={handleResultSelect}
          onGoTo={(place) => { setDestination(place); setAutoPlanKey((k) => k + 1); setPlannerOpen(true); }}
        />
      </div>

      {picking && (
        <div
          role="status"
          className={`${FLOATING_CARD} flex items-center justify-between gap-3 p-3.5`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cta/20 text-foreground">
              <MapPin className="h-4 w-4" aria-hidden />
            </span>
            <p className="text-sm font-medium leading-snug">
              Toque no mapa para marcar {picking === 'origin' ? 'a origem' : 'o destino'}
            </p>
          </div>
          <button
            type="button"
            className="glass-pill glass-interactive flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Cancelar seleção no mapa"
            onClick={() => { setPicking(null); setPlannerOpen(true); }}
          >
            <X className="h-4 w-4" aria-hidden />
            Cancelar
          </button>
        </div>
      )}
      {(rideCandidate || ownRide) && !picking && (
        <div className={plannerOpen ? "max-md:invisible max-md:pointer-events-none" : undefined}>
          <RidePanel candidate={rideCandidate} own={ownRide} now={now} onCloseCandidate={closeRideCandidate} />
        </div>
      )}
      {journey && !picking && !plannerOpen && !rideCandidate && !ownRide && (
        <div
          role="status"
          className={`${FLOATING_CARD} p-4 text-sm`}
        >
          <p className="text-base font-bold leading-snug tabular-nums">Percurso de cerca de {journey.durationMinutes} min</p>
          <p className="mt-1 text-xs text-foreground/75">
            {journey.legs.some(l => l.mode === 'walk' && l.walkingRoute !== 'geoapify')
              ? 'Há caminhadas aproximadas. Confira os acessos a pé.'
              : 'Tempos estimados. Os traçados do transporte são aproximados.'}
          </p>
          <div className="mt-3 flex flex-col gap-2 min-[340px]:flex-row">
            <button
              type="button"
              onClick={() => setPlannerOpen(true)}
              className="glass-interactive min-h-11 flex-1 rounded-xl border border-foreground/18 bg-background/60 px-3 text-sm font-semibold text-foreground hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Outras rotas
            </button>
            <button
              type="button"
              onClick={() => setJourney(null)}
              className="glass-interactive min-h-11 rounded-xl px-3.5 text-sm font-semibold text-foreground/80 hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Fechar rota
            </button>
          </div>
        </div>
      )}
      {plannerMounted && <div className={plannerOpen ? undefined : 'hidden'}><Suspense fallback={
        <div
          role="status"
          aria-label="Abrindo planejador de rotas"
          className="glass-panel-dense fixed inset-0 z-40 flex flex-col gap-4 p-4 safe-top text-foreground md:inset-auto md:bottom-4 md:left-[96px] md:top-4 md:w-[360px] md:rounded-[1.75rem] lg:w-[400px]"
        >
          <div className="flex items-center justify-between pt-2">
            <div className="skeleton-shimmer h-6 w-36 rounded-lg" />
            <div className="skeleton-shimmer h-11 w-11 rounded-full" />
          </div>
          <div className="skeleton-shimmer h-28 w-full rounded-[1.25rem]" />
          <div className="grid grid-cols-3 gap-2">
            <div className="skeleton-shimmer h-12 rounded-xl" />
            <div className="skeleton-shimmer h-12 rounded-xl" />
            <div className="skeleton-shimmer h-12 rounded-xl" />
          </div>
          <div className="skeleton-shimmer h-12 w-full rounded-2xl" />
          <span className="sr-only">Abrindo planejador de rotas…</span>
        </div>
      }>
        <JourneyPanel origin={origin} destination={destination} autoPlanKey={autoPlanKey} onOrigin={setOrigin} onDestination={setDestination} onClose={closePlanner} onSelect={selectJourney}
          onPick={field => { setPicking(field); setPlannerOpen(false); }} />
      </Suspense></div>}

      <div id="bottom-sheet" className={plannerOpen ? "invisible pointer-events-none" : undefined} aria-hidden={plannerOpen}>
        <BottomSheet
          selectedStation={selectedStation}
          selectedPlatform={selectedPlatform}
          onSelectPlatform={setSelectedPlatform}
          metroTrains={metroTrainsQuery.data}
          metroStatus={scheduleQuery.data?.find(s => s.dt_afetada_alteracao?.slice(0, 10) === new Date(now - 10800000).toISOString().slice(0, 10)) ?? scheduleQuery.data?.find(s => Number(s.id_dia_semana) % 7 === new Date(now - 10800000).getUTCDay())}
          metroRealtimeMode={metroRealtimeMode}
          isMetroLoading={metroTrainsQuery.isLoading}
          metroError={metroError}
          isBusLoading={isBusLoading}
          busError={busError}
          onRetryBus={() => { retryRouteDetails(); lineRoutesQueries[selectedLines.indexOf(focusedLine || '')]?.refetch(); }}
          busLastUpdate={busLastUpdate}
          busDataQuality={busDataQuality}
          now={now}
          selectedStopId={selectedStopId}
          onSelectStop={setSelectedStopId}
          socketState={socketState}
          selectedLines={selectedLines}
          focusedLine={focusedLine}
          onSelectFocusedLine={setFocusedLine}
          onRemoveLine={handleRemoveLine}
          selectedStationCode={selectedStationCode}
          onSelectStationCode={setSelectedStationCode}
          lineDirections={lineDirections}
          onChangeLineDirection={(line, dir) =>
            setLineDirections((prev) => ({ ...prev, [line]: dir }))
          }
          activeBusRoutesData={activeBusRoutesData}
          busVehicles={filteredBusVehicles}
          onSelectResult={handleResultSelect}
          isRealtimeFallback={isSseFallback}
          busMode={busMode}
          onBusModeChange={changeBusMode}
          uses3D={use3D}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
          onShare={shareCurrentView}
          onOpenNearbyLine={openLineAtStop}
          onOpenNearbyStation={openStation}
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          nearbyOpen={nearbyOpen}
          onNearbyOpenChange={setNearbyOpen}
          hasCachedRoutes={Object.values(staleRoutes).some(Boolean)}
        />
      </div>

      <div
        className={plannerOpen || picking ? "max-md:invisible max-md:pointer-events-none" : undefined}
      >
        <BottomNav
          activeTab={activeTab}
          onChangeTab={handleSelectNavTab}
          favoritesCount={favorites.length}
        />
      </div>
    </main>
  );
}
