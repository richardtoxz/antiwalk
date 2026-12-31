"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useQueryClient } from "@tanstack/react-query";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import type { LngLat } from "@/lib/geo/route-geometry";
import { createMetroEntranceFeatures } from "@/lib/map/features";
import {
  readFavoriteStops,
  readFavoriteStopsOnServer,
  subscribeFavoriteStops,
} from "@/lib/navigation/favorite-stops";
import {
  lineSelection,
  readFavorites,
  readFavoritesOnServer,
  stationSelection,
  subscribeFavorites,
  toggleFavorite,
} from "@/lib/navigation/favorites";
import { BACKEND_BACK_EVENT } from "@/lib/transport/connection";
import {
  getErrorMessage,
  useBusLinesQuery,
  useMetroScheduleQuery,
  useMetroStationsQuery,
  useMetroTrainsQuery,
} from "@/lib/transport/hooks";
import { saveActiveJourney } from "@/lib/navigation/journey-guide";
import { journeyVehicles, tripOfLeg, type JourneyStage } from "@/lib/navigation/journey-map";
import type { LinkTarget } from "@/lib/navigation/share-link";
import { CURRENT_LOCATION, type JourneyOption } from "@/lib/transport/journeys";
import { METRO_STATIONS_MAP } from "@/lib/transport/metro-catalog";
import { readOwnRide, readOwnRideOnServer, subscribeOwnRide } from "@/lib/transport/rides";
import type { MetroScheduleEntry } from "@/lib/transport/types";
import { usePageVisible } from "@/lib/transport/visibility";
import BottomNav from "./BottomNav";
import BottomSheet from "./BottomSheet";
import type { RideCandidate } from "./RidePanel";
import SearchBar from "./SearchBar";
import { useTheme } from "./ThemeProvider";
import ShellOverlays from "./shell/ShellOverlays";
import { visibleMapPadding } from "./shell/map-padding";
import { useMapControls } from "./shell/useMapControls";
import { useBusLineData } from "./shell/useBusLineData";
import { useMapLayers } from "./shell/useMapLayers";
import { useMetroRealtime } from "./shell/useMetroRealtime";
import {
  DEFAULT_MOBILITY_LAYERS,
  useMobilityMapLayers,
  type BikeStationFilter,
  type MobilityLayerKey,
  type MobilityLayersState,
} from "./shell/useMobilityMapLayers";
import RouteOnMap from "./shell/RouteOnMap";
import { useIsDesktop, type SnapPoint } from "./sheet/useDraggableSheet";
import { useTransit3DLayer } from "./shell/useTransit3DLayer";
import { resolveEffectivePlatform, transitSelectionReducer, useTransitSelection } from "./shell/useTransitSelection";
import { useUrlSync } from "./shell/useUrlSync";
import { useVehicleAnimation } from "./shell/useVehicleAnimation";

function MapMissing() {
  return (
    <p className="flex h-full items-center justify-center p-8 text-center text-sm">
      Não foi possível carregar o mapa. A busca, os horários e as rotas continuam disponíveis.
    </p>
  );
}

// The map library is larger than the rest of the app: search and buttons do not wait for it. It is asked for here,
// not when first drawn, so that it starts to load at once.
const mapModule =
  typeof window === "undefined"
    ? Promise.resolve({ default: MapMissing })
    : import("./Map").catch(() => ({ default: MapMissing }));
const NO_LINES: GeoJSON.FeatureCollection<GeoJSON.LineString> = { type: "FeatureCollection", features: [] };
const NO_STOPS: GeoJSON.FeatureCollection<GeoJSON.Point> = { type: "FeatureCollection", features: [] };

const MapView = dynamic(() => mapModule, { ssr: false });

function resolveTodayMetroStatus(schedule: MetroScheduleEntry[] | undefined): MetroScheduleEntry | undefined {
  if (!schedule || schedule.length === 0) return undefined;
  const brasiliaNow = new Date(Date.now() - 10800000);
  const todayIso = brasiliaNow.toISOString().slice(0, 10);
  const todayDow = brasiliaNow.getUTCDay();
  return (
    schedule.find((s) => s.dt_afetada_alteracao?.slice(0, 10) === todayIso) ??
    schedule.find((s) => Number(s.id_dia_semana) % 7 === todayDow)
  );
}

export default function TransitShell() {
  const queryClient = useQueryClient();
  const { resolvedTheme } = useTheme();
  const visible = usePageVisible();
  const shellRef = useRef<HTMLElement>(null);
  const lastVehicleFrameRef = useRef<GeoJSON.FeatureCollection<GeoJSON.Point>>({
    type: "FeatureCollection",
    features: [],
  });

  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries();
    };
    window.addEventListener(BACKEND_BACK_EVENT, refresh);
    return () => window.removeEventListener(BACKEND_BACK_EVENT, refresh);
  }, [queryClient]);

  const selection = useTransitSelection();
  const { state } = selection;
  const phone = !useIsDesktop();
  // A route being looked at in the planner is on the map as it will be once followed: with its lines and their buses.
  const shown = useMemo(
    () =>
      state.plannerOpen && state.preview
        ? transitSelectionReducer(state, { type: "SELECT_JOURNEY", option: state.preview })
        : state,
    [state],
  );
  const shownJourney = shown.journey;

  const [mapInstance, setMapInstance] = useState<maplibregl.Map | null>(null);
  const [rideCandidate, setRideCandidate] = useState<RideCandidate | null>(null);
  const [mobilityLayers, setMobilityLayers] = useState<MobilityLayersState>(DEFAULT_MOBILITY_LAYERS);
  const [bikeFilter, setBikeFilter] = useState<BikeStationFilter>("all");
  const ownRide = useSyncExternalStore(subscribeOwnRide, readOwnRide, readOwnRideOnServer);
  const [cardSnap, setCardSnap] = useState<SnapPoint>("half");
  const [guideStage, setGuideStage] = useState<JourneyStage | null>(null);
  const panelOverMap = state.activeTab !== "explore" || state.nearbyOpen;
  /** The journey has the map to itself: nothing else was opened over it. */
  const following =
    Boolean(state.journey) &&
    !state.plannerOpen &&
    !state.guideAside &&
    !panelOverMap &&
    !state.picking &&
    !rideCandidate &&
    !ownRide;
  /** On phones, following a journey leaves only its card over the map. */
  const guideAlone = phone && following;
  const stage = following && guideStage && state.journey?.legs.includes(guideStage.leg) ? guideStage : null;
  const favorites = useSyncExternalStore(subscribeFavorites, readFavorites, readFavoritesOnServer);
  const favoriteStops = useSyncExternalStore(
    subscribeFavoriteStops,
    readFavoriteStops,
    readFavoriteStopsOnServer,
  );
  const closeRideCandidate = useCallback(() => setRideCandidate(null), []);
  const toggleMobilityLayer = useCallback((key: MobilityLayerKey) => {
    setMobilityLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const clearMobilityLayers = useCallback(() => {
    setMobilityLayers(DEFAULT_MOBILITY_LAYERS);
  }, []);

  const stationsQuery = useMetroStationsQuery();
  const scheduleQuery = useMetroScheduleQuery();
  const linesQuery = useBusLinesQuery();

  const bus = useBusLineData({
    selectedLines: shown.selectedLines,
    focusedLine: shown.focusedLine,
    lineDirections: shown.lineDirections,
    boardings: shown.boardings,
    routeOverrides: shown.routeOverrides,
  });

  const selectedStation = state.selectedStationCode ? stationsQuery.data?.[state.selectedStationCode] : undefined;
  const metroEntrances = useMemo(() => createMetroEntranceFeatures(selectedStation), [selectedStation]);
  const effectivePlatform = useMemo(
    () => resolveEffectivePlatform(selectedStation, state.selectedPlatform),
    [selectedStation, state.selectedPlatform],
  );

  const { selectResult, changeLineDirection, openStopBoard } = selection;
  const openLink = useCallback(
    ({ line, direction, stop }: LinkTarget) => {
      if (stop) return openStopBoard({ ...stop, lines: [] });
      if (!line) return;
      selectResult(lineSelection(line));
      if (direction !== undefined) changeLineDirection(line, direction);
    },
    [selectResult, changeLineDirection, openStopBoard],
  );

  useUrlSync({
    state,
    focusedDirection: state.focusedLine ? (bus.effectiveLineDirections[state.focusedLine] ?? 0) : 0,
    phone,
    onHydrate: selection.hydrateFromUrl,
    onRestoreView: selection.restoreView,
    onOpenLink: openLink,
  });

  const { socketState, allMetroTrains, metroRealtimeMode } = useMetroRealtime({
    visible,
    selectedStationCode: state.selectedStationCode,
    effectivePlatform,
  });

  const metroTrainsQuery = useMetroTrainsQuery(
    state.selectedStationCode ?? undefined,
    effectivePlatform ?? undefined,
    visible && metroRealtimeMode === "polling" ? 20000 : false,
  );
  const metroError = state.selectedStationCode && metroTrainsQuery.error ? getErrorMessage(metroTrainsQuery.error) : null;
  const metroStatus = useMemo(() => resolveTodayMetroStatus(scheduleQuery.data), [scheduleQuery.data]);

  // Of a route only what the passenger does is drawn: their stretch of each line and their buses. Beside the
  // panel of a line, on wide screens, the rest of it stays faint.
  const routeOnly = Boolean(shownJourney) && (state.plannerOpen || guideAlone);
  const { activeBusRoutesData, effectiveLineDirections, directionMatchedVehicles, routeLineFeatures, routeStopsFeatures } = bus;
  const mapLines = useMemo(() => {
    if (routeOnly) return NO_LINES;
    if (!following) return routeLineFeatures;
    return {
      ...routeLineFeatures,
      features: routeLineFeatures.features.map((line) => ({ ...line, properties: { ...line.properties, isFaint: true } })),
    };
  }, [routeOnly, following, routeLineFeatures]);
  const mapStops = routeOnly ? NO_STOPS : routeStopsFeatures;
  const takenVehicles = useMemo(
    () =>
      shownJourney
        ? journeyVehicles(shownJourney, stage, directionMatchedVehicles, (leg) => {
            const line = leg.line?.trim() ?? "";
            const trip = tripOfLeg(activeBusRoutesData[line], leg, effectiveLineDirections[line]);
            return trip ? { stops: trip.stops, line: trip.coordinates.map(([lat, lng]) => [lng, lat] as LngLat) } : null;
          })
        : [],
    [shownJourney, stage, directionMatchedVehicles, activeBusRoutesData, effectiveLineDirections],
  );
  const mapVehicles = routeOnly ? takenVehicles : directionMatchedVehicles;
  const stageBus = useMemo<LngLat | null>(() => {
    const own = stage?.vehicleId && takenVehicles.find(({ vehicleId }) => String(vehicleId) === stage.vehicleId);
    return own ? [own.lng, own.lat] : null;
  }, [stage, takenVehicles]);

  const transit3D = useTransit3DLayer({
    mapInstance,
    lineOpen: shown.selectedLines.length > 0,
    routeLineFeatures: mapLines,
    routeStopsFeatures: mapStops,
    lastVehicleFrameRef,
    toVehicles3DRef: bus.toVehicles3DRef,
  });

  const { buildRideCandidate } = bus;
  const { setActiveTab, selectJourney } = selection;

  const focusedRouteLine = useMemo<LngLat[]>(() => {
    const effectiveLine =
      state.focusedLine ??
      (!state.selectedStationCode && state.selectedLines.length > 0
        ? state.selectedLines[state.selectedLines.length - 1]
        : null);
    if (!effectiveLine) return [];
    const routeData = bus.activeBusRoutesData[effectiveLine];
    if (!routeData) return [];
    const directionId = bus.effectiveLineDirections[effectiveLine] ?? 0;
    const direction = routeData.directions.find((d) => d.directionId === directionId);
    const coords = direction?.tripDetails?.coordinates;
    if (!coords || coords.length < 2) return [];
    return coords.map(([lat, lng]) => [lng, lat] as LngLat);
  }, [
    state.focusedLine,
    state.selectedStationCode,
    state.selectedLines,
    bus.activeBusRoutesData,
    bus.effectiveLineDirections,
  ]);

  useMapControls(mapInstance, shellRef);

  const focusMapLocation = useCallback(
    (lat: number, lng: number) => {
      if (!mapInstance || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
      // On the next frame, when the panel that asked for it may already have given way to the guide.
      requestAnimationFrame(() => {
        const pad = visibleMapPadding(true, shellRef.current);
        mapInstance.easeTo({
          center: [lng, lat],
          zoom: Math.max(mapInstance.getZoom(), 15.5),
          offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
          duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600,
        });
      });
    },
    [mapInstance],
  );

  // A station opened by search, favorite or link is often far from what the map shows.
  useEffect(() => {
    const station = state.selectedStationCode ? METRO_STATIONS_MAP[state.selectedStationCode] : undefined;
    if (station) focusMapLocation(station.latitude, station.longitude);
  }, [state.selectedStationCode, focusMapLocation]);

  // So is a stop.
  const stopBoard = state.selectedStopBoard;
  useEffect(() => {
    if (stopBoard) focusMapLocation(stopBoard.lat, stopBoard.lng);
  }, [stopBoard, focusMapLocation]);

  const openRideCandidate = useCallback(
    (key: string, alightStopId?: number) => {
      const candidate = buildRideCandidate(key);
      if (!candidate) return false;
      setActiveTab("explore");
      setRideCandidate({ ...candidate, alightStopId });
      return true;
    },
    [buildRideCandidate, setActiveTab],
  );

  const {
    syncBusPopupPosition,
    refreshBusPopupHtml,
    fitJourneyBounds,
    openManagedPopup,
    openBusPopup,
    closePopupByKind,
  } = useMapLayers({
    mapInstance,
    shellRef,
    resolvedTheme,
    visible,
    routeLineFeatures: mapLines,
    routeStopsFeatures: mapStops,
    metroEntrances,
    lastVehicleFrameRef,
    allMetroTrains,
    focusedLine: shown.focusedLine,
    effectiveLineDirections: bus.effectiveLineDirections,
    activeBusRoutesData: bus.activeBusRoutesData,
    selectedStopId: shown.selectedStopId,
    journey: shown.journey,
    picking: state.picking,
    directionMatchedVehicles: mapVehicles,
    ownRide,
    ensure3DLayerOnTop: transit3D.ensureLayerOnTop,
    onSelectStationCode: selection.selectStationCode,
    onSelectStop: selection.selectStop,
    onOpenRideCandidate: openRideCandidate,
    onCompletePicking: selection.completePicking,
  });

  const { focusedBusVehicles } = bus;
  const showVehicle = useCallback(
    (vehicleId: string) => {
      const vehicle = focusedBusVehicles.find((v) => String(v.vehicleId) === vehicleId);
      if (!mapInstance || !vehicle) return;
      mapInstance.stop();
      void mapInstance.once("moveend", () => openBusPopup(`${vehicle.lineShortName}:${vehicleId}`));
      focusMapLocation(vehicle.lat, vehicle.lng);
    },
    [mapInstance, focusedBusVehicles, openBusPopup, focusMapLocation],
  );

  const { layerStatus: mobilityLayerStatus } = useMobilityMapLayers({
    mapInstance,
    resolvedTheme,
    visible,
    activeLayers: mobilityLayers,
    bikeFilter,
    picking: state.picking,
    ensure3DLayerOnTop: transit3D.ensureLayerOnTop,
    openManagedPopup,
    closePopupByKind,
  });

  useVehicleAnimation({
    mapInstance,
    directionMatchedVehicles: mapVehicles,
    activeBusRoutesData: bus.activeBusRoutesData,
    routeLineFeatures: bus.routeLineFeatures,
    visible,
    transit3DRef: transit3D.transit3DRef,
    watchFrameRateRef: transit3D.watchFrameRateRef,
    onSlow3D: transit3D.markSlow3DRuntime,
    lastVehicleFrameRef,
    toVehicles3DRef: bus.toVehicles3DRef,
    onBusPositionFrame: syncBusPopupPosition,
    onFreshnessTick: refreshBusPopupHtml,
  });

  const handleSelectJourney = useCallback(
    (option: JourneyOption) => {
      // A copy, so choosing the same journey again also frames it again.
      selectJourney({ ...option });
    },
    [selectJourney],
  );

  const openOtherRoutes = () => {
    if (!state.journey || state.destination) return selection.setPlannerOpen(true, "results");
    // The journey came back after a reload, without the search that found it.
    const { from } = state.journey.legs[0];
    if (from.name !== CURRENT_LOCATION) selection.setOrigin(from);
    selection.openPlannerTo(state.journey.legs[state.journey.legs.length - 1].to);
  };

  const alertAlighting = useCallback(
    (busKey: string, stopId: number) => {
      if (openRideCandidate(busKey, stopId)) return true;
      // The line may have been closed or turned around: the next try finds the bus on the map.
      if (state.journey) handleSelectJourney(state.journey);
      return false;
    },
    [openRideCandidate, handleSelectJourney, state.journey],
  );

  useEffect(() => {
    if (state.hydratedFromUrl) saveActiveJourney(state.journey);
  }, [state.hydratedFromUrl, state.journey]);

  const openLineAtStop = useCallback(
    (line: string, stopId?: number, tripId?: number) =>
      selectResult(lineSelection(line), stopId ? { stopId, tripId } : undefined),
    [selectResult],
  );
  const openStation = useCallback(
    (code: string, name: string) => selectResult(stationSelection(code, name)),
    [selectResult],
  );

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
      if (error instanceof DOMException && error.name === "AbortError") return "shared";
      return "failed";
    }
  }, []);

  const hasSelection =
    state.focusedLine !== null ||
    state.selectedLines.length > 0 ||
    Boolean(state.selectedStationCode) ||
    Boolean(state.selectedStopBoard);
  const isNearbyActive = state.activeTab === "explore" && state.nearbyOpen;
  const isOpenExplore = state.activeTab === "explore" && !hasSelection && !state.nearbyOpen && !guideAlone;
  const underRoute = state.plannerOpen || guideAlone;
  const desktopDrawerOpen =
    state.plannerOpen || state.activeTab !== "explore" || state.nearbyOpen || hasSelection;

  return (
    <main
      ref={shellRef}
      data-route-card={phone && underRoute ? "" : undefined}
      data-drawer-open={desktopDrawerOpen ? "true" : undefined}
      className="relative h-dvh w-full overflow-hidden bg-background"
    >
      <a
        href="#bottom-sheet"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Pular para o conteúdo principal
      </a>

      <div className="absolute inset-0 z-0">
        <MapView onMapReady={setMapInstance} onMapDestroy={() => setMapInstance(null)} />
      </div>

      {mapInstance && shownJourney && !(phone && state.plannerOpen && state.plannerView === "form") && (
        <RouteOnMap
          map={mapInstance}
          journey={shownJourney}
          stage={stage}
          bus={stageBus}
          asked={state.origin?.name === CURRENT_LOCATION}
          active={state.plannerOpen || following}
          cardSnap={phone ? cardSnap : "half"}
          fit={fitJourneyBounds}
        />
      )}

      <div className={underRoute ? "pointer-events-none invisible" : undefined} aria-hidden={underRoute}>
        <SearchBar
          lines={linesQuery.data?.lines ?? []}
          stations={stationsQuery.data}
          isLoading={linesQuery.isLoading || stationsQuery.isLoading}
          onSelectResult={selection.selectResult}
          onGoTo={selection.openPlannerTo}
          onOpenStop={openStopBoard}
          onOpenPlanner={() => selection.setPlannerOpen(true, "form")}
        />
      </div>

      <ShellOverlays
        isOpenExplore={isOpenExplore}
        panelOverMap={panelOverMap}
        isNearbyActive={isNearbyActive}
        onToggleNearby={() => {
          if (isNearbyActive) {
            selection.setNearbyOpen(false);
          } else {
            selection.setActiveTab("explore");
            selection.setNearbyOpen(true);
          }
        }}
        mobilityLayers={mobilityLayers}
        bikeFilter={bikeFilter}
        mobilityLayerStatus={mobilityLayerStatus}
        onToggleMobilityLayer={toggleMobilityLayer}
        onChangeBikeFilter={setBikeFilter}
        onClearMobilityLayers={clearMobilityLayers}
        picking={state.picking}
        onCancelPicking={selection.cancelPicking}
        rideCandidate={rideCandidate}
        ownRide={ownRide}
        onCloseRideCandidate={closeRideCandidate}
        journey={state.journey}
        phone={phone}
        guideAside={state.guideAside}
        onGuideAside={selection.setGuideAside}
        onRouteCardSnap={setCardSnap}
        onJourneyStage={setGuideStage}
        onOtherRoutes={openOtherRoutes}
        onAlightAlert={alertAlighting}
        onClearJourney={selection.clearJourney}
        plannerMounted={state.plannerMounted}
        plannerOpen={state.plannerOpen}
        plannerView={state.plannerView}
        onPlannerView={(view) => selection.setPlannerOpen(true, view)}
        onPlan={selection.plan}
        onPreviewJourney={selection.previewJourney}
        origin={state.origin}
        destination={state.destination}
        autoPlanKey={state.autoPlanKey}
        searched={state.searched}
        onOrigin={selection.setOrigin}
        onDestination={selection.setDestination}
        onClosePlanner={selection.closePlanner}
        onSelectJourney={handleSelectJourney}
        onPickJourneyField={selection.startPicking}
        onOpenStop={openStopBoard}
      />

      <div
        id="bottom-sheet"
        className={underRoute ? "pointer-events-none invisible" : undefined}
        aria-hidden={underRoute}
      >
        <BottomSheet
          selectedStation={selectedStation}
          isStationsLoading={stationsQuery.isLoading}
          selectedPlatform={effectivePlatform}
          onSelectPlatform={selection.selectPlatform}
          metroTrains={metroTrainsQuery.data}
          metroStatus={metroStatus}
          metroRealtimeMode={metroRealtimeMode}
          isMetroLoading={metroTrainsQuery.isLoading}
          metroError={metroError}
          isBusLoading={bus.isBusLoading}
          busError={bus.busError}
          onRetryBus={bus.retryBus}
          busLastUpdate={bus.busLastUpdate}
          busStatus={bus.focusedBusStatus}
          floatingCard={rideCandidate ?? ownRide?.shareToken ?? state.journey}
          selectedStopId={state.selectedStopId}
          onSelectStop={selection.selectStop}
          socketState={socketState}
          selectedLines={state.selectedLines}
          focusedLine={state.focusedLine}
          onSelectFocusedLine={selection.selectFocusedLine}
          onRemoveLine={selection.removeLine}
          selectedStationCode={state.selectedStationCode}
          onSelectStationCode={selection.selectStationCode}
          lineDirections={bus.effectiveLineDirections}
          onChangeLineDirection={selection.changeLineDirection}
          activeBusRoutesData={bus.activeBusRoutesData}
          busVehicles={bus.focusedBusVehicles}
          busesOtherWay={bus.busesOtherWay}
          onShowVehicle={showVehicle}
          routeLine={focusedRouteLine}
          selectedStopBoard={state.selectedStopBoard}
          onOpenStopBoard={openStopBoard}
          onCloseStopBoard={selection.closeStopBoard}
          onFocusStopLocation={focusMapLocation}
          onSelectResult={selection.selectResult}
          isRealtimeFallback={bus.isSseFallback}
          hasCachedRoutes={bus.hasFocusedCachedRoute}
          busMode={transit3D.busMode}
          onBusModeChange={transit3D.changeBusMode}
          uses3D={transit3D.use3D}
          slow3DActive={transit3D.slow3DActive}
          onResetSlow3D={transit3D.resetSlow3D}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
          onShare={shareCurrentView}
          onOpenNearbyLine={openLineAtStop}
          onOpenNearbyStation={openStation}
          onPlanToPlace={selection.openPlannerTo}
          onPickSavedPlace={selection.startPickingSavedPlace}
          activeTab={state.activeTab}
          onChangeTab={selection.setActiveTab}
          nearbyOpen={state.nearbyOpen}
          onNearbyOpenChange={selection.setNearbyOpen}
        />
      </div>

      <div className={underRoute || state.picking ? "max-md:pointer-events-none max-md:invisible" : undefined}>
        <BottomNav
          activeTab={state.activeTab}
          onChangeTab={selection.selectNavTab}
          favoritesCount={favorites.length + favoriteStops.length}
        />
      </div>
    </main>
  );
}
