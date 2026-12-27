"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import * as maplibregl from "maplibre-gl";
import { safelyRunMapOperation, upsertGeoJsonSource } from "@/lib/map/features";
import {
  BIKE_LANES_LAYER_ID,
  BIKE_LANES_SOURCE_ID,
  BIKE_RACKS_LAYER_ID,
  BIKE_RACKS_SOURCE_ID,
  BIKE_STATIONS_LABEL_LAYER_ID,
  BIKE_STATIONS_LAYER_ID,
  BIKE_STATIONS_SOURCE_ID,
  INTEGRATION_AREAS_FILL_LAYER_ID,
  INTEGRATION_AREAS_LINE_LAYER_ID,
  INTEGRATION_AREAS_SOURCE_ID,
  SBA_POINTS_LAYER_ID,
  SBA_POINTS_SOURCE_ID,
  TERMINALS_LABEL_LAYER_ID,
  TERMINALS_LAYER_ID,
  TERMINALS_SOURCE_ID,
  buildBikeLanePopup,
  buildBikeRackPopup,
  buildBikeStationPopup,
  buildSbaPopup,
  buildTerminalPopup,
  createBikeRacksGeoJSON,
  createBikeStationsGeoJSON,
  createIntegrationAreasGeoJSON,
  createSbaPointsGeoJSON,
  createTerminalsGeoJSON,
  sanitizeBikeLanesGeoJSON,
} from "@/lib/map/mobility-layers";
import {
  getBikeLanes,
  getBikeRacks,
  getBikeStations,
  getIntegrationAreas,
  getSbaPoints,
  getTransitTerminals,
  type BikeStationsQueryOptions,
} from "@/lib/transport/mobility";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import type { ManagedPopupKind } from "./useMapLayers";
import type { PickingTarget } from "./useTransitSelection";

export type MobilityLayerKey =
  | "bikeStations"
  | "bikeLanes"
  | "bikeRacks"
  | "sbaPoints"
  | "terminals"
  | "integrationAreas";

export type BikeStationFilter = "all" | "available" | "electric" | "docks";

export type MobilityLayersState = Record<MobilityLayerKey, boolean>;

export interface MobilityLayerStatus {
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  count: number | null;
}

export const DEFAULT_MOBILITY_LAYERS: MobilityLayersState = {
  bikeStations: false,
  bikeLanes: false,
  bikeRacks: false,
  sbaPoints: false,
  terminals: false,
  integrationAreas: false,
};

const STATIC_STALE_TIME_MS = 60 * 60 * 1000;
const BIKE_REFETCH_INTERVAL_MS = 30_000;
const POPUP_TOP_MARGIN = 92;

const INTERACTIVE_MOBILITY_LAYERS = [
  BIKE_STATIONS_LAYER_ID,
  SBA_POINTS_LAYER_ID,
  TERMINALS_LAYER_ID,
  BIKE_RACKS_LAYER_ID,
  BIKE_LANES_LAYER_ID,
] as const;

function bikeFilterToOptions(filter: BikeStationFilter): BikeStationsQueryOptions | undefined {
  switch (filter) {
    case "available":
      return { availableOnly: true };
    case "electric":
      return { electricOnly: true };
    case "docks":
      return { docksOnly: true };
    case "all":
    default:
      return undefined;
  }
}

function removeLayersAndSource(
  map: maplibregl.Map,
  layerIds: readonly string[],
  sourceId: string,
): void {
  for (const layerId of layerIds) {
    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }
  }
  if (map.getSource(sourceId)) {
    map.removeSource(sourceId);
  }
}

function removeAllMobilityLayers(map: maplibregl.Map): void {
  if (!map.getStyle()) return;
  safelyRunMapOperation("cleanup-mobility-layers", () => {
    removeLayersAndSource(
      map,
      [BIKE_STATIONS_LABEL_LAYER_ID, BIKE_STATIONS_LAYER_ID],
      BIKE_STATIONS_SOURCE_ID,
    );
    removeLayersAndSource(map, [SBA_POINTS_LAYER_ID], SBA_POINTS_SOURCE_ID);
    removeLayersAndSource(
      map,
      [TERMINALS_LABEL_LAYER_ID, TERMINALS_LAYER_ID],
      TERMINALS_SOURCE_ID,
    );
    removeLayersAndSource(map, [BIKE_RACKS_LAYER_ID], BIKE_RACKS_SOURCE_ID);
    removeLayersAndSource(map, [BIKE_LANES_LAYER_ID], BIKE_LANES_SOURCE_ID);
    removeLayersAndSource(
      map,
      [INTEGRATION_AREAS_LINE_LAYER_ID, INTEGRATION_AREAS_FILL_LAYER_ID],
      INTEGRATION_AREAS_SOURCE_ID,
    );
  });
}

export function useMobilityMapLayers({
  mapInstance,
  resolvedTheme,
  visible,
  activeLayers,
  bikeFilter,
  picking,
  ensure3DLayerOnTop,
  openManagedPopup,
  closePopupByKind,
}: {
  mapInstance: maplibregl.Map | null;
  resolvedTheme: "light" | "dark";
  visible: boolean;
  activeLayers: MobilityLayersState;
  bikeFilter: BikeStationFilter;
  picking: PickingTarget | null;
  ensure3DLayerOnTop: (map: maplibregl.Map) => void;
  openManagedPopup: (
    map: maplibregl.Map,
    popup: maplibregl.Popup,
    kind: ManagedPopupKind,
    busKey?: string,
  ) => void;
  closePopupByKind: (kind: ManagedPopupKind) => void;
}) {
  const bikeStationsQuery = useQuery({
    queryKey: transportQueryKeys.mobility.bikeStations(bikeFilter),
    queryFn: ({ signal }) => getBikeStations(bikeFilterToOptions(bikeFilter), signal),
    enabled: activeLayers.bikeStations && visible,
    staleTime: 15_000,
    refetchInterval: activeLayers.bikeStations && visible ? BIKE_REFETCH_INTERVAL_MS : false,
    retry: 1,
  });

  const bikeLanesQuery = useQuery({
    queryKey: transportQueryKeys.mobility.bikeLanes(),
    queryFn: ({ signal }) => getBikeLanes(undefined, signal),
    enabled: activeLayers.bikeLanes && visible,
    staleTime: STATIC_STALE_TIME_MS,
    retry: 1,
  });

  const bikeRacksQuery = useQuery({
    queryKey: transportQueryKeys.mobility.bikeRacks(),
    queryFn: ({ signal }) => getBikeRacks(undefined, signal),
    enabled: activeLayers.bikeRacks && visible,
    staleTime: STATIC_STALE_TIME_MS,
    retry: 1,
  });

  const sbaPointsQuery = useQuery({
    queryKey: transportQueryKeys.mobility.sbaPoints(),
    queryFn: ({ signal }) => getSbaPoints(undefined, signal),
    enabled: activeLayers.sbaPoints && visible,
    staleTime: STATIC_STALE_TIME_MS,
    retry: 1,
  });

  const terminalsQuery = useQuery({
    queryKey: transportQueryKeys.mobility.terminals(false),
    queryFn: ({ signal }) => getTransitTerminals({ includeMetro: false }, signal),
    enabled: activeLayers.terminals && visible,
    staleTime: STATIC_STALE_TIME_MS,
    retry: 1,
  });

  const integrationAreasQuery = useQuery({
    queryKey: transportQueryKeys.mobility.integrationAreas(),
    queryFn: ({ signal }) => getIntegrationAreas(signal),
    enabled: activeLayers.integrationAreas && visible,
    staleTime: STATIC_STALE_TIME_MS,
    retry: 1,
  });

  const bikeStationsGeoJSON = useMemo(
    () => createBikeStationsGeoJSON(bikeStationsQuery.data?.stations ?? []),
    [bikeStationsQuery.data],
  );
  const bikeLanesGeoJSON = useMemo(
    () => sanitizeBikeLanesGeoJSON(bikeLanesQuery.data),
    [bikeLanesQuery.data],
  );
  const bikeRacksGeoJSON = useMemo(
    () => createBikeRacksGeoJSON(bikeRacksQuery.data?.racks ?? []),
    [bikeRacksQuery.data],
  );
  const sbaPointsGeoJSON = useMemo(
    () => createSbaPointsGeoJSON(sbaPointsQuery.data?.points ?? []),
    [sbaPointsQuery.data],
  );
  const terminalsGeoJSON = useMemo(
    () => createTerminalsGeoJSON(terminalsQuery.data?.terminals ?? []),
    [terminalsQuery.data],
  );
  const integrationAreasGeoJSON = useMemo(
    () => createIntegrationAreasGeoJSON(integrationAreasQuery.data?.areas ?? []),
    [integrationAreasQuery.data],
  );

  const openMobilityLayerRef = useRef<MobilityLayerKey | null>(null);

  // Latest-value refs keep style.load and map click listeners stable without re-registering.
  const latestRef = useRef({
    resolvedTheme,
    activeLayers,
    picking,
    bikeStationsGeoJSON,
    bikeLanesGeoJSON,
    bikeRacksGeoJSON,
    sbaPointsGeoJSON,
    terminalsGeoJSON,
    integrationAreasGeoJSON,
    ensure3DLayerOnTop,
    openManagedPopup,
    closePopupByKind,
  });

  useEffect(() => {
    latestRef.current = {
      resolvedTheme,
      activeLayers,
      picking,
      bikeStationsGeoJSON,
      bikeLanesGeoJSON,
      bikeRacksGeoJSON,
      sbaPointsGeoJSON,
      terminalsGeoJSON,
      integrationAreasGeoJSON,
      ensure3DLayerOnTop,
      openManagedPopup,
      closePopupByKind,
    };
  }, [
    resolvedTheme,
    activeLayers,
    picking,
    bikeStationsGeoJSON,
    bikeLanesGeoJSON,
    bikeRacksGeoJSON,
    sbaPointsGeoJSON,
    terminalsGeoJSON,
    integrationAreasGeoJSON,
    ensure3DLayerOnTop,
    openManagedPopup,
    closePopupByKind,
  ]);

  const syncMobilityLayers = useCallback((map: maplibregl.Map) => {
    if (!map.getStyle()) return;
    const current = latestRef.current;
    const isDark = current.resolvedTheme === "dark";
    const beforeTransitId = map.getLayer("metro-lines-layer")
      ? "metro-lines-layer"
      : undefined;

    safelyRunMapOperation("sync-mobility-map-layers", () => {
      // 1. Integration areas (polygons underneath transit lines)
      if (
        current.activeLayers.integrationAreas &&
        current.integrationAreasGeoJSON.features.length > 0
      ) {
        upsertGeoJsonSource(
          map,
          INTEGRATION_AREAS_SOURCE_ID,
          current.integrationAreasGeoJSON,
        );
        if (!map.getLayer(INTEGRATION_AREAS_FILL_LAYER_ID)) {
          map.addLayer(
            {
              id: INTEGRATION_AREAS_FILL_LAYER_ID,
              type: "fill",
              source: INTEGRATION_AREAS_SOURCE_ID,
              paint: {
                "fill-color": isDark ? "#38bdf8" : "#0284c7",
                "fill-opacity": isDark ? 0.18 : 0.14,
              },
            },
            beforeTransitId,
          );
        } else {
          map.setPaintProperty(
            INTEGRATION_AREAS_FILL_LAYER_ID,
            "fill-color",
            isDark ? "#38bdf8" : "#0284c7",
          );
          map.setPaintProperty(
            INTEGRATION_AREAS_FILL_LAYER_ID,
            "fill-opacity",
            isDark ? 0.18 : 0.14,
          );
        }

        if (!map.getLayer(INTEGRATION_AREAS_LINE_LAYER_ID)) {
          map.addLayer(
            {
              id: INTEGRATION_AREAS_LINE_LAYER_ID,
              type: "line",
              source: INTEGRATION_AREAS_SOURCE_ID,
              paint: {
                "line-color": isDark ? "#7dd3fc" : "#0369a1",
                "line-width": 1.75,
                "line-dasharray": [3, 2],
                "line-opacity": 0.85,
              },
            },
            beforeTransitId,
          );
        } else {
          map.setPaintProperty(
            INTEGRATION_AREAS_LINE_LAYER_ID,
            "line-color",
            isDark ? "#7dd3fc" : "#0369a1",
          );
        }
      } else {
        removeLayersAndSource(
          map,
          [INTEGRATION_AREAS_LINE_LAYER_ID, INTEGRATION_AREAS_FILL_LAYER_ID],
          INTEGRATION_AREAS_SOURCE_ID,
        );
      }

      // 2. Bike lanes (IDE-DF)
      if (
        current.activeLayers.bikeLanes &&
        current.bikeLanesGeoJSON.features.length > 0
      ) {
        upsertGeoJsonSource(map, BIKE_LANES_SOURCE_ID, current.bikeLanesGeoJSON);
        if (!map.getLayer(BIKE_LANES_LAYER_ID)) {
          map.addLayer(
            {
              id: BIKE_LANES_LAYER_ID,
              type: "line",
              source: BIKE_LANES_SOURCE_ID,
              layout: {
                "line-join": "round",
                "line-cap": "round",
              },
              paint: {
                "line-color": isDark ? "#34d399" : "#059669",
                "line-width": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  10,
                  2,
                  14,
                  3.5,
                  17,
                  5.5,
                ],
                "line-opacity": 0.88,
              },
            },
            beforeTransitId,
          );
        } else {
          map.setPaintProperty(
            BIKE_LANES_LAYER_ID,
            "line-color",
            isDark ? "#34d399" : "#059669",
          );
        }
      } else {
        removeLayersAndSource(map, [BIKE_LANES_LAYER_ID], BIKE_LANES_SOURCE_ID);
      }

      // 3. Bike racks (DFTrans)
      if (
        current.activeLayers.bikeRacks &&
        current.bikeRacksGeoJSON.features.length > 0
      ) {
        upsertGeoJsonSource(map, BIKE_RACKS_SOURCE_ID, current.bikeRacksGeoJSON);
        if (!map.getLayer(BIKE_RACKS_LAYER_ID)) {
          map.addLayer({
            id: BIKE_RACKS_LAYER_ID,
            type: "circle",
            source: BIKE_RACKS_SOURCE_ID,
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10,
                3.5,
                14,
                5,
                17,
                7,
              ],
              "circle-color": "#0d9488",
              "circle-stroke-width": 1.8,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
      } else {
        removeLayersAndSource(map, [BIKE_RACKS_LAYER_ID], BIKE_RACKS_SOURCE_ID);
      }

      // 4. Terminals & BRT
      if (
        current.activeLayers.terminals &&
        current.terminalsGeoJSON.features.length > 0
      ) {
        upsertGeoJsonSource(map, TERMINALS_SOURCE_ID, current.terminalsGeoJSON);
        if (!map.getLayer(TERMINALS_LAYER_ID)) {
          map.addLayer({
            id: TERMINALS_LAYER_ID,
            type: "circle",
            source: TERMINALS_SOURCE_ID,
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10,
                5,
                14,
                7,
                17,
                9,
              ],
              "circle-color": [
                "match",
                ["get", "stationType"],
                "B",
                "#4f46e5",
                "R",
                "#7c3aed",
                "#6366f1",
              ],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
        if (!map.getLayer(TERMINALS_LABEL_LAYER_ID)) {
          map.addLayer({
            id: TERMINALS_LABEL_LAYER_ID,
            type: "symbol",
            source: TERMINALS_SOURCE_ID,
            minzoom: 12.5,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 10.5,
              "text-offset": [0, 1.3],
              "text-anchor": "top",
              "text-max-width": 10,
            },
            paint: {
              "text-color": isDark ? "#EFE9DC" : "#141414",
              "text-halo-color": isDark ? "#000000" : "#ffffff",
              "text-halo-width": 1.5,
            },
          });
        } else {
          map.setPaintProperty(
            TERMINALS_LABEL_LAYER_ID,
            "text-color",
            isDark ? "#EFE9DC" : "#141414",
          );
          map.setPaintProperty(
            TERMINALS_LABEL_LAYER_ID,
            "text-halo-color",
            isDark ? "#000000" : "#ffffff",
          );
        }
      } else {
        removeLayersAndSource(
          map,
          [TERMINALS_LABEL_LAYER_ID, TERMINALS_LAYER_ID],
          TERMINALS_SOURCE_ID,
        );
      }

      // 5. SBA Card points
      if (
        current.activeLayers.sbaPoints &&
        current.sbaPointsGeoJSON.features.length > 0
      ) {
        upsertGeoJsonSource(map, SBA_POINTS_SOURCE_ID, current.sbaPointsGeoJSON);
        if (!map.getLayer(SBA_POINTS_LAYER_ID)) {
          map.addLayer({
            id: SBA_POINTS_LAYER_ID,
            type: "circle",
            source: SBA_POINTS_SOURCE_ID,
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10,
                4.5,
                14,
                6.5,
                17,
                8.5,
              ],
              "circle-color": [
                "case",
                ["==", ["get", "issuesCard"], true],
                "#2563eb",
                "#0284c7",
              ],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
      } else {
        removeLayersAndSource(map, [SBA_POINTS_LAYER_ID], SBA_POINTS_SOURCE_ID);
      }

      // 6. Bike Brasília live stations
      if (
        current.activeLayers.bikeStations &&
        current.bikeStationsGeoJSON.features.length > 0
      ) {
        upsertGeoJsonSource(
          map,
          BIKE_STATIONS_SOURCE_ID,
          current.bikeStationsGeoJSON,
        );
        if (!map.getLayer(BIKE_STATIONS_LAYER_ID)) {
          map.addLayer({
            id: BIKE_STATIONS_LAYER_ID,
            type: "circle",
            source: BIKE_STATIONS_SOURCE_ID,
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10,
                5,
                13,
                7.5,
                16,
                10,
              ],
              "circle-color": [
                "match",
                ["get", "availabilityState"],
                "good",
                "#16a34a",
                "low",
                "#f59e0b",
                "empty",
                "#dc2626",
                "#737373",
              ],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
        if (!map.getLayer(BIKE_STATIONS_LABEL_LAYER_ID)) {
          map.addLayer({
            id: BIKE_STATIONS_LABEL_LAYER_ID,
            type: "symbol",
            source: BIKE_STATIONS_SOURCE_ID,
            minzoom: 12.5,
            layout: {
              "text-field": ["to-string", ["get", "bikesAvailable"]],
              "text-font": ["Noto Sans Medium"],
              "text-size": 9.5,
              "text-anchor": "center",
              "text-allow-overlap": true,
            },
            paint: {
              "text-color": "#ffffff",
              "text-halo-color": "#000000",
              "text-halo-width": 0.6,
            },
          });
        }
      } else {
        removeLayersAndSource(
          map,
          [BIKE_STATIONS_LABEL_LAYER_ID, BIKE_STATIONS_LAYER_ID],
          BIKE_STATIONS_SOURCE_ID,
        );
      }

      // Always keep the 3D custom transit layer on top when present.
      current.ensure3DLayerOnTop(map);
    });
  }, []);

  // Re-apply mobility layers after style.load (theme switches) and clean up on unmount.
  useEffect(() => {
    if (!mapInstance) return;

    const handleStyleLoad = () => {
      syncMobilityLayers(mapInstance);
    };

    if (mapInstance.getStyle()) {
      handleStyleLoad();
    }

    mapInstance.on("style.load", handleStyleLoad);
    return () => {
      mapInstance.off("style.load", handleStyleLoad);
      latestRef.current.closePopupByKind("mobility");
      removeAllMobilityLayers(mapInstance);
    };
  }, [mapInstance, syncMobilityLayers]);

  // Incremental updates when toggles, data, or theme change.
  useEffect(() => {
    if (!mapInstance) return;
    syncMobilityLayers(mapInstance);

    const openLayer = openMobilityLayerRef.current;
    if (openLayer && !activeLayers[openLayer]) {
      openMobilityLayerRef.current = null;
      closePopupByKind("mobility");
    }
  }, [
    mapInstance,
    resolvedTheme,
    activeLayers,
    bikeStationsGeoJSON,
    bikeLanesGeoJSON,
    bikeRacksGeoJSON,
    sbaPointsGeoJSON,
    terminalsGeoJSON,
    integrationAreasGeoJSON,
    syncMobilityLayers,
    closePopupByKind,
  ]);

  // Interactive click & hover handlers routed through the single managed popup controller.
  useEffect(() => {
    if (!mapInstance) return;

    const showMobilityPopup = (
      layerKey: MobilityLayerKey,
      lngLat: maplibregl.LngLatLike,
      html: string,
    ) => {
      const popup = new maplibregl.Popup({ maxWidth: "300px" })
        .setLngLat(lngLat)
        .setHTML(html);
      openMobilityLayerRef.current = layerKey;
      popup.on("close", () => {
        if (openMobilityLayerRef.current === layerKey) {
          openMobilityLayerRef.current = null;
        }
      });
      latestRef.current.openManagedPopup(mapInstance, popup, "mobility");

      const top = popup.getElement()?.getBoundingClientRect().top;
      if (top !== undefined && top < POPUP_TOP_MARGIN) {
        mapInstance.panBy([0, top - POPUP_TOP_MARGIN], { duration: 300 });
      }
    };

    const handleBikeStationClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (latestRef.current.picking) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      showMobilityPopup("bikeStations", e.lngLat, buildBikeStationPopup(feature.properties));
    };

    const handleSbaClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (latestRef.current.picking) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      showMobilityPopup("sbaPoints", e.lngLat, buildSbaPopup(feature.properties));
    };

    const handleTerminalClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (latestRef.current.picking) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      showMobilityPopup("terminals", e.lngLat, buildTerminalPopup(feature.properties));
    };

    const handleBikeRackClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (latestRef.current.picking) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      showMobilityPopup("bikeRacks", e.lngLat, buildBikeRackPopup(feature.properties));
    };

    const handleBikeLaneClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (latestRef.current.picking) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      showMobilityPopup("bikeLanes", e.lngLat, buildBikeLanePopup(feature.properties));
    };

    const handleMouseEnter = () => {
      if (!latestRef.current.picking) {
        mapInstance.getCanvas().style.cursor = "pointer";
      }
    };
    const handleMouseLeave = () => {
      if (!latestRef.current.picking) {
        mapInstance.getCanvas().style.cursor = "";
      }
    };

    mapInstance.on("click", BIKE_STATIONS_LAYER_ID, handleBikeStationClick);
    mapInstance.on("click", SBA_POINTS_LAYER_ID, handleSbaClick);
    mapInstance.on("click", TERMINALS_LAYER_ID, handleTerminalClick);
    mapInstance.on("click", BIKE_RACKS_LAYER_ID, handleBikeRackClick);
    mapInstance.on("click", BIKE_LANES_LAYER_ID, handleBikeLaneClick);

    for (const layer of INTERACTIVE_MOBILITY_LAYERS) {
      mapInstance.on("mouseenter", layer, handleMouseEnter);
      mapInstance.on("mouseleave", layer, handleMouseLeave);
    }

    return () => {
      openMobilityLayerRef.current = null;
      latestRef.current.closePopupByKind("mobility");
      mapInstance.off("click", BIKE_STATIONS_LAYER_ID, handleBikeStationClick);
      mapInstance.off("click", SBA_POINTS_LAYER_ID, handleSbaClick);
      mapInstance.off("click", TERMINALS_LAYER_ID, handleTerminalClick);
      mapInstance.off("click", BIKE_RACKS_LAYER_ID, handleBikeRackClick);
      mapInstance.off("click", BIKE_LANES_LAYER_ID, handleBikeLaneClick);

      for (const layer of INTERACTIVE_MOBILITY_LAYERS) {
        mapInstance.off("mouseenter", layer, handleMouseEnter);
        mapInstance.off("mouseleave", layer, handleMouseLeave);
      }
    };
  }, [mapInstance]);

  const layerStatus = useMemo<Record<MobilityLayerKey, MobilityLayerStatus>>(
    () => ({
      bikeStations: {
        isLoading: bikeStationsQuery.isLoading,
        isFetching: bikeStationsQuery.isFetching,
        isError: bikeStationsQuery.isError,
        count: bikeStationsQuery.data ? bikeStationsGeoJSON.features.length : null,
      },
      bikeLanes: {
        isLoading: bikeLanesQuery.isLoading,
        isFetching: bikeLanesQuery.isFetching,
        isError: bikeLanesQuery.isError,
        count: bikeLanesQuery.data ? bikeLanesGeoJSON.features.length : null,
      },
      bikeRacks: {
        isLoading: bikeRacksQuery.isLoading,
        isFetching: bikeRacksQuery.isFetching,
        isError: bikeRacksQuery.isError,
        count: bikeRacksQuery.data ? bikeRacksGeoJSON.features.length : null,
      },
      sbaPoints: {
        isLoading: sbaPointsQuery.isLoading,
        isFetching: sbaPointsQuery.isFetching,
        isError: sbaPointsQuery.isError,
        count: sbaPointsQuery.data ? sbaPointsGeoJSON.features.length : null,
      },
      terminals: {
        isLoading: terminalsQuery.isLoading,
        isFetching: terminalsQuery.isFetching,
        isError: terminalsQuery.isError,
        count: terminalsQuery.data ? terminalsGeoJSON.features.length : null,
      },
      integrationAreas: {
        isLoading: integrationAreasQuery.isLoading,
        isFetching: integrationAreasQuery.isFetching,
        isError: integrationAreasQuery.isError,
        count: integrationAreasQuery.data
          ? integrationAreasGeoJSON.features.length
          : null,
      },
    }),
    [
      bikeStationsQuery.isLoading,
      bikeStationsQuery.isFetching,
      bikeStationsQuery.isError,
      bikeStationsQuery.data,
      bikeStationsGeoJSON.features.length,
      bikeLanesQuery.isLoading,
      bikeLanesQuery.isFetching,
      bikeLanesQuery.isError,
      bikeLanesQuery.data,
      bikeLanesGeoJSON.features.length,
      bikeRacksQuery.isLoading,
      bikeRacksQuery.isFetching,
      bikeRacksQuery.isError,
      bikeRacksQuery.data,
      bikeRacksGeoJSON.features.length,
      sbaPointsQuery.isLoading,
      sbaPointsQuery.isFetching,
      sbaPointsQuery.isError,
      sbaPointsQuery.data,
      sbaPointsGeoJSON.features.length,
      terminalsQuery.isLoading,
      terminalsQuery.isFetching,
      terminalsQuery.isError,
      terminalsQuery.data,
      terminalsGeoJSON.features.length,
      integrationAreasQuery.isLoading,
      integrationAreasQuery.isFetching,
      integrationAreasQuery.isError,
      integrationAreasQuery.data,
      integrationAreasGeoJSON.features.length,
    ],
  );

  return { layerStatus };
}
