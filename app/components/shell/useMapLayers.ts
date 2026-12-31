"use client";

import { useCallback, useEffect, useRef } from "react";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification } from "maplibre-gl";
import {
  boundsOf,
  escapeHtml,
  latLngToLngLat,
  ROUTE_LAYER_ID,
  ROUTE_SOURCE_ID,
  safelyRunMapOperation,
  START_RIDE_ATTRIBUTE,
  STOPS_LAYER_ID,
  STOPS_SOURCE_ID,
  upsertGeoJsonSource,
  vehiclePopup,
  VEHICLES_LAYER_ID,
  VEHICLES_SOURCE_ID,
} from "@/lib/map/features";
import { MapPopup } from "@/lib/map/popup";
import { pathThrough, type LngLat } from "@/lib/map/vehicle-motion";
import { isNearPath } from "@/lib/navigation/journey-map";
import { saveSavedPlace } from "@/lib/navigation/saved-places";
import { CURRENT_LOCATION, type JourneyLeg, type JourneyOption, type Place } from "@/lib/transport/journeys";
import {
  getMetroLinesGeoJSON,
  getMetroStationsGeoJSON,
  getMetroTrainsGeoJSON,
  METRO_STATIONS_MAP,
  parseActiveTrains,
  type RawTrainArrival,
} from "@/lib/transport/metro-data";
import { positionQuality } from "@/lib/transport/quality";
import type { OwnRide } from "@/lib/transport/rides";
import type { BusRouteDetailsResponse } from "@/lib/transport/types";
import { visibleMapPadding } from "./map-padding";
import type { PickingTarget } from "./useTransitSelection";
import type { DirectionalBusVehicle } from "./useVehicleAnimation";

const STOPS_EDGE_LAYER_ID = "bus-stops-edge-layer";
/** Zoom from which every stop of the open line is drawn. */
const STOPS_MIN_ZOOM = 14;
const JOURNEY_SOURCE_ID = "journey-source";
const JOURNEY_LAYER_ID = "journey-layer";
const JOURNEY_BIKE_LAYER_ID = "journey-bike-layer";
const JOURNEY_PLACES_SOURCE_ID = "journey-places-source";
const JOURNEY_PLACES_LAYER_ID = "journey-places-layer";
const JOURNEY_PLACES_TEXT_LAYER_ID = "journey-places-text-layer";
const METRO_ENTRANCES_SOURCE_ID = "metro-entrances-source";
const METRO_ENTRANCES_LAYER_ID = "metro-entrances-layer";

const INTERACTIVE_LAYERS = [
  "metro-stations-layer",
  STOPS_LAYER_ID,
  STOPS_EDGE_LAYER_ID,
  VEHICLES_LAYER_ID,
  "metro-trains-layer",
] as const;

export type ManagedPopupKind = "bus" | "stop" | "train" | "mobility";

interface ActivePopupState {
  popup: maplibregl.Popup;
  kind: ManagedPopupKind;
  busKey?: string;
}

function buildFreshMetroTrainsGeoJSON(rawTrains: RawTrainArrival[], now: number) {
  const active = parseActiveTrains(
    rawTrains.filter((t) => t.fetchedAt && now - Date.parse(t.fetchedAt) <= 45000),
  );
  return getMetroTrainsGeoJSON(active);
}

function applyStopSelectionPaint(map: maplibregl.Map, selectedStopId: number | null) {
  if (!map.getStyle()) return;
  const selected: ExpressionSpecification = ["==", ["to-number", ["get", "stopId"]], selectedStopId ?? -1];
  if (map.getLayer(STOPS_LAYER_ID)) {
    map.setPaintProperty(STOPS_LAYER_ID, "circle-radius", [
      "interpolate",
      ["linear"],
      ["zoom"],
      STOPS_MIN_ZOOM,
      ["case", selected, 7, ["get", "isEdge"], 5, 2.5],
      17,
      ["case", selected, 9, ["get", "isEdge"], 6.5, 5],
    ]);
    map.setPaintProperty(STOPS_LAYER_ID, "circle-color", [
      "case",
      selected,
      "#F5A300",
      ["get", "isEdge"],
      ["get", "color"],
      "#ffffff",
    ]);
  }
  if (map.getLayer(STOPS_EDGE_LAYER_ID)) {
    map.setPaintProperty(STOPS_EDGE_LAYER_ID, "circle-radius", ["case", selected, 7, 5]);
    map.setPaintProperty(STOPS_EDGE_LAYER_ID, "circle-color", ["case", selected, "#F5A300", ["get", "color"]]);
  }
}

/** A leg by bus arrives as straight lines between stops: draw it along the streets once the line is known. */
function legPath(leg: JourneyLeg, routes: Record<string, BusRouteDetailsResponse>): LngLat[] {
  const direction = leg.mode === "bus" && leg.line
    ? routes[leg.line.trim()]?.directions.find((d) => d.directionId === (leg.directionId ?? 0))
    : undefined;
  const line = direction?.tripDetails?.coordinates.map(([lat, lng]) => latLngToLngLat(lat, lng)) ?? [];
  return line.length >= 2 && leg.path.length >= 2 ? pathThrough(line, leg.path) : leg.path;
}

/** Where the journey starts and ends, and where the passenger gets on and off. */
function journeyPlaces({ legs }: JourneyOption): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const place = (kind: string, label: string, { lng, lat }: Place): GeoJSON.Feature<GeoJSON.Point> => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: { kind, label },
  });
  const rides = legs.filter(({ mode }) => mode === "bus" || mode === "metro");
  return {
    type: "FeatureCollection",
    features: [
      ...rides.flatMap((leg) => [place("stop", "Desça", leg.to), place("stop", "Embarque", leg.from)]),
      // Whoever leaves from where they are already has their own dot there.
      ...(legs[0].from.name === CURRENT_LOCATION ? [] : [place("start", "Saída", legs[0].from)]),
      place("end", "Destino", legs[legs.length - 1].to),
    ],
  };
}

function syncJourneyPlaces(map: maplibregl.Map, journey: JourneyOption | null, isDark: boolean) {
  if (!journey?.legs.length) {
    for (const id of [JOURNEY_PLACES_TEXT_LAYER_ID, JOURNEY_PLACES_LAYER_ID]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(JOURNEY_PLACES_SOURCE_ID)) map.removeSource(JOURNEY_PLACES_SOURCE_ID);
    return;
  }
  upsertGeoJsonSource(map, JOURNEY_PLACES_SOURCE_ID, journeyPlaces(journey));
  if (!map.getLayer(JOURNEY_PLACES_LAYER_ID)) {
    map.addLayer({
      id: JOURNEY_PLACES_LAYER_ID,
      type: "circle",
      source: JOURNEY_PLACES_SOURCE_ID,
      paint: {
        "circle-radius": ["match", ["get", "kind"], "end", 9, "start", 6, 5],
        "circle-color": ["match", ["get", "kind"], "end", "#dc2626", "#ffffff"],
        "circle-stroke-width": 3,
        "circle-stroke-color": ["match", ["get", "kind"], "end", "#ffffff", "start", "#8C8273", "#B87900"],
      },
    });
  }
  if (!map.getLayer(JOURNEY_PLACES_TEXT_LAYER_ID)) {
    map.addLayer({
      id: JOURNEY_PLACES_TEXT_LAYER_ID,
      type: "symbol",
      source: JOURNEY_PLACES_SOURCE_ID,
      layout: {
        // From afar the stops are too close together to name.
        "text-field": ["step", ["zoom"], ["match", ["get", "kind"], "stop", "", ["get", "label"]], 13, ["get", "label"]],
        "text-font": ["Noto Sans Medium"],
        "text-size": ["match", ["get", "kind"], "end", 14, 12],
        "text-variable-anchor": ["top", "bottom", "left", "right"],
        "text-radial-offset": 1.1,
        "text-justify": "auto",
        "symbol-sort-key": ["match", ["get", "kind"], "end", 0, "start", 1, 2],
      },
      paint: {
        "text-color": isDark ? "#EFE9DC" : "#141414",
        "text-halo-color": isDark ? "#000000" : "#ffffff",
        "text-halo-width": 2,
      },
    });
  }
}

function syncJourneyOverlayLayers(
  map: maplibregl.Map,
  activeJourney: JourneyOption | null,
  routes: Record<string, BusRouteDetailsResponse>,
): boolean {
  if (!activeJourney) {
    if (map.getLayer(JOURNEY_BIKE_LAYER_ID)) map.removeLayer(JOURNEY_BIKE_LAYER_ID);
    if (map.getLayer(JOURNEY_LAYER_ID)) map.removeLayer(JOURNEY_LAYER_ID);
    if (map.getSource(JOURNEY_SOURCE_ID)) map.removeSource(JOURNEY_SOURCE_ID);
    return false;
  }

  const features: GeoJSON.Feature<GeoJSON.LineString>[] = activeJourney.legs
    .filter((l) => l.path.length >= 2)
    .map((l) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: legPath(l, routes) },
      properties: { mode: l.mode },
    }));
  upsertGeoJsonSource(map, JOURNEY_SOURCE_ID, { type: "FeatureCollection", features });

  let added = false;
  if (!map.getLayer(JOURNEY_LAYER_ID)) {
    map.addLayer({
      id: JOURNEY_LAYER_ID,
      type: "line",
      source: JOURNEY_SOURCE_ID,
      filter: ["!=", ["get", "mode"], "bike"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-width": 5,
        "line-opacity": 0.9,
        "line-color": [
          "match",
          ["get", "mode"],
          "walk",
          "#8C8273",
          "metro",
          "#16a34a",
          "#F5A300",
        ],
      },
    });
    added = true;
  }

  if (!map.getLayer(JOURNEY_BIKE_LAYER_ID)) {
    map.addLayer({
      id: JOURNEY_BIKE_LAYER_ID,
      type: "line",
      source: JOURNEY_SOURCE_ID,
      filter: ["==", ["get", "mode"], "bike"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-width": 5,
        "line-opacity": 0.92,
        "line-color": "#0f766e",
        "line-dasharray": [2.2, 1.4],
      },
    });
    added = true;
  }

  return added;
}

export function useMapLayers({
  mapInstance,
  shellRef,
  resolvedTheme,
  visible,
  routeLineFeatures,
  routeStopsFeatures,
  metroEntrances,
  lastVehicleFrameRef,
  allMetroTrains,
  focusedLine,
  effectiveLineDirections,
  activeBusRoutesData,
  selectedStopId,
  journey,
  picking,
  directionMatchedVehicles,
  ownRide,
  ensure3DLayerOnTop,
  onSelectStationCode,
  onSelectStop,
  onOpenRideCandidate,
  onCompletePicking,
}: {
  mapInstance: maplibregl.Map | null;
  shellRef: React.RefObject<HTMLElement | null>;
  resolvedTheme: "light" | "dark";
  visible: boolean;
  routeLineFeatures: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  routeStopsFeatures: GeoJSON.FeatureCollection<GeoJSON.Point>;
  metroEntrances: GeoJSON.FeatureCollection<GeoJSON.Point>;
  lastVehicleFrameRef: React.RefObject<GeoJSON.FeatureCollection<GeoJSON.Point>>;
  allMetroTrains: RawTrainArrival[];
  focusedLine: string | null;
  effectiveLineDirections: Record<string, number>;
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>;
  selectedStopId: number | null;
  journey: JourneyOption | null;
  picking: PickingTarget | null;
  directionMatchedVehicles: DirectionalBusVehicle[];
  ownRide: OwnRide | null;
  ensure3DLayerOnTop: (map: maplibregl.Map) => void;
  onSelectStationCode: (code: string) => void;
  onSelectStop: (stopId: number, lineShortName: string) => void;
  onOpenRideCandidate: (key: string) => void;
  onCompletePicking: (place: Place) => void;
}) {
  const activePopupRef = useRef<ActivePopupState | null>(null);
  const flownToStopRef = useRef<number | null>(null);
  const lastFittedRouteKeyRef = useRef<string | null>(null);

  // Latest-value refs keep the single style.load coordinator and map click listeners stable.
  const themeRef = useRef(resolvedTheme);
  const routeLineRef = useRef(routeLineFeatures);
  const routeStopsRef = useRef(routeStopsFeatures);
  const metroEntrancesRef = useRef(metroEntrances);
  const allMetroTrainsRef = useRef(allMetroTrains);
  const selectedStopIdRef = useRef(selectedStopId);
  const journeyRef = useRef(journey);
  const routesRef = useRef(activeBusRoutesData);
  const pickingRef = useRef(picking);
  const vehiclesRef = useRef(directionMatchedVehicles);
  const canStartRideRef = useRef(!ownRide);
  const ensure3DOnTopRef = useRef(ensure3DLayerOnTop);
  const onSelectStationRef = useRef(onSelectStationCode);
  const onSelectStopRef = useRef(onSelectStop);
  const onOpenRideCandidateRef = useRef(onOpenRideCandidate);
  const onCompletePickingRef = useRef(onCompletePicking);

  useEffect(() => {
    themeRef.current = resolvedTheme;
  }, [resolvedTheme]);
  useEffect(() => {
    routeLineRef.current = routeLineFeatures;
  }, [routeLineFeatures]);
  useEffect(() => {
    routeStopsRef.current = routeStopsFeatures;
  }, [routeStopsFeatures]);
  useEffect(() => {
    metroEntrancesRef.current = metroEntrances;
  }, [metroEntrances]);
  useEffect(() => {
    allMetroTrainsRef.current = allMetroTrains;
  }, [allMetroTrains]);
  useEffect(() => {
    selectedStopIdRef.current = selectedStopId;
  }, [selectedStopId]);
  useEffect(() => {
    journeyRef.current = journey;
    routesRef.current = activeBusRoutesData;
  }, [journey, activeBusRoutesData]);
  useEffect(() => {
    pickingRef.current = picking;
  }, [picking]);
  useEffect(() => {
    vehiclesRef.current = directionMatchedVehicles;
  }, [directionMatchedVehicles]);
  useEffect(() => {
    canStartRideRef.current = !ownRide;
  }, [ownRide]);
  useEffect(() => {
    ensure3DOnTopRef.current = ensure3DLayerOnTop;
  }, [ensure3DLayerOnTop]);
  useEffect(() => {
    onSelectStationRef.current = onSelectStationCode;
  }, [onSelectStationCode]);
  useEffect(() => {
    onSelectStopRef.current = onSelectStop;
  }, [onSelectStop]);
  useEffect(() => {
    onOpenRideCandidateRef.current = onOpenRideCandidate;
  }, [onOpenRideCandidate]);
  useEffect(() => {
    onCompletePickingRef.current = onCompletePicking;
  }, [onCompletePicking]);

  // Single popup controller: closes any open popup before attaching a new one.
  const openManagedPopup = useCallback(
    (map: maplibregl.Map, popup: maplibregl.Popup, kind: ManagedPopupKind, busKey?: string) => {
      activePopupRef.current?.popup.remove();
      popup.addTo(map);
      activePopupRef.current = { popup, kind, busKey };
      popup.on("close", () => {
        if (activePopupRef.current?.popup === popup) {
          activePopupRef.current = null;
        }
      });

      // The sheet and the search bar cover part of the map: bring the popup into what is left.
      const box = popup.getElement()?.getBoundingClientRect();
      if (!box) return;
      const pad = visibleMapPadding(false, shellRef.current);
      const right = window.innerWidth - pad.right;
      const bottom = window.innerHeight - pad.bottom;
      // On narrow screens it goes under the buttons rather than out of the other side.
      const x = box.right > right ? Math.min(box.right - right, Math.max(0, box.left - 8)) : Math.min(0, box.left - pad.left);
      const y = box.bottom > bottom ? box.bottom - bottom : Math.min(0, box.top - pad.top);
      if (x || y) map.panBy([x, y], { duration: 300 });
    },
    [shellRef],
  );

  const closePopupByKind = useCallback((kind: ManagedPopupKind) => {
    if (activePopupRef.current?.kind === kind) {
      activePopupRef.current.popup.remove();
      activePopupRef.current = null;
    }
  }, []);

  const syncBusPopupPosition = useCallback((positions: Map<string, { point: LngLat; heading: number }>) => {
    const active = activePopupRef.current;
    if (!active || active.kind !== "bus" || !active.busKey) return;
    const drawn = positions.get(active.busKey);
    if (drawn) {
      active.popup.setLngLat(drawn.point);
    }
  }, []);

  const refreshBusPopupHtml = useCallback(() => {
    const active = activePopupRef.current;
    if (!active || active.kind !== "bus" || !active.busKey) return;
    const now = Date.now();
    const vehicle = vehiclesRef.current.find(
      (v) => `${v.lineShortName}:${v.vehicleId}` === active.busKey && positionQuality(v, now) !== "expired",
    );
    if (!vehicle) {
      active.popup.remove();
      activePopupRef.current = null;
      return;
    }
    active.popup.setHTML(vehiclePopup(vehicle, now, { canStartRide: canStartRideRef.current }));
  }, []);

  // Keep open bus popup HTML in sync when vehicle data or ownRide changes.
  useEffect(() => {
    refreshBusPopupHtml();
  }, [directionMatchedVehicles, ownRide, refreshBusPopupHtml]);

  /**
   * Deterministic single style.load coordinator:
   * Order (bottom -> top): metro base -> bus routes -> bus stops -> bus 2D vehicles -> metro trains -> journey -> 3D layer.
   */
  const syncAllLayers = useCallback(
    (map: maplibregl.Map) => {
      if (!map.getStyle()) return;

      safelyRunMapOperation("sync-all-map-layers", () => {
        const isDark = themeRef.current === "dark";

        // 1. Metro base (lines + stations)
        upsertGeoJsonSource(map, "metro-lines-source", getMetroLinesGeoJSON());
        if (!map.getLayer("metro-lines-layer")) {
          map.addLayer({
            id: "metro-lines-layer",
            type: "line",
            source: "metro-lines-source",
            paint: {
              "line-color": ["get", "lineColor"],
              "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 10, 2, 14, 4.5, 18, 7.5],
              "line-opacity": 0.75,
            },
            layout: { "line-join": "round", "line-cap": "round" },
          });
        }

        upsertGeoJsonSource(map, "metro-stations-source", getMetroStationsGeoJSON());
        if (!map.getLayer("metro-stations-layer")) {
          map.addLayer({
            id: "metro-stations-layer",
            type: "circle",
            source: "metro-stations-source",
            paint: {
              "circle-radius": ["interpolate", ["exponential", 1.5], ["zoom"], 10, 3, 14, 5.5, 18, 8],
              "circle-color": "#ffffff",
              "circle-stroke-width": ["interpolate", ["exponential", 1.5], ["zoom"], 10, 1.5, 14, 2.5, 18, 3.5],
              "circle-stroke-color": [
                "match",
                ["get", "linha"],
                "Ceilândia",
                "#ff6b09",
                "Samambaia",
                "#00b074",
                "#8C8273",
              ],
              "circle-opacity": 1.0,
              "circle-stroke-opacity": 1.0,
            },
          });
        }

        if (!map.getLayer("metro-stations-text-layer")) {
          map.addLayer({
            id: "metro-stations-text-layer",
            type: "symbol",
            source: "metro-stations-source",
            minzoom: 12.5,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 11,
              "text-offset": [0, 1.2],
              "text-anchor": "top",
            },
            paint: {
              "text-color": isDark ? "#EFE9DC" : "#141414",
              "text-halo-color": isDark ? "#000000" : "#ffffff",
              "text-halo-width": 1.5,
            },
          });
        } else {
          map.setPaintProperty("metro-stations-text-layer", "text-color", isDark ? "#EFE9DC" : "#141414");
          map.setPaintProperty("metro-stations-text-layer", "text-halo-color", isDark ? "#000000" : "#ffffff");
        }

        // Street entrances of the selected station
        upsertGeoJsonSource(map, METRO_ENTRANCES_SOURCE_ID, metroEntrancesRef.current);
        if (!map.getLayer(METRO_ENTRANCES_LAYER_ID)) {
          map.addLayer({
            id: METRO_ENTRANCES_LAYER_ID,
            type: "circle",
            source: METRO_ENTRANCES_SOURCE_ID,
            minzoom: 14.5,
            paint: {
              "circle-radius": 6,
              "circle-color": "#1d4ed8",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });
          map.addLayer({
            id: "metro-entrances-text-layer",
            type: "symbol",
            source: METRO_ENTRANCES_SOURCE_ID,
            minzoom: 15,
            layout: {
              "text-field": ["match", ["get", "wheelchair"], "yes", "Acesso com acessibilidade", "limited", "Acesso com acessibilidade limitada", "Acesso"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 11,
              "text-offset": [0, 0.9],
              "text-anchor": "top",
              "text-max-width": 9,
            },
            paint: { "text-color": "#ffffff", "text-halo-color": "#1d4ed8", "text-halo-width": 1.5 },
          });
        }

        // 2. Bus routes
        upsertGeoJsonSource(map, ROUTE_SOURCE_ID, routeLineRef.current);
        if (!map.getLayer(ROUTE_LAYER_ID)) {
          map.addLayer({
            id: ROUTE_LAYER_ID,
            type: "line",
            source: ROUTE_SOURCE_ID,
            paint: {
              "line-color": ["get", "color"],
              "line-width": 4,
              "line-opacity": ["case", ["boolean", ["get", "isFaint"], false], 0.2, ["get", "isStale"], 0.4, 0.85],
            },
          });
        }

        // 3. Bus stops (terminals always visible below zoom 14, all stops from zoom 14)
        upsertGeoJsonSource(map, STOPS_SOURCE_ID, routeStopsRef.current);
        if (!map.getLayer(STOPS_EDGE_LAYER_ID)) {
          map.addLayer({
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

        if (!map.getLayer(STOPS_LAYER_ID)) {
          map.addLayer({
            id: STOPS_LAYER_ID,
            type: "circle",
            source: STOPS_SOURCE_ID,
            minzoom: STOPS_MIN_ZOOM,
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                STOPS_MIN_ZOOM,
                ["case", ["get", "isEdge"], 5, 2.5],
                17,
                ["case", ["get", "isEdge"], 6.5, 5],
              ],
              "circle-color": ["case", ["get", "isEdge"], ["get", "color"], "#ffffff"],
              "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], STOPS_MIN_ZOOM, 1.5, 17, 2],
              "circle-stroke-color": ["case", ["get", "isEdge"], "#ffffff", ["get", "color"]],
            },
          });
        }
        applyStopSelectionPaint(map, selectedStopIdRef.current);

        // 4. Bus 2D vehicles (flat click targets + line labels)
        upsertGeoJsonSource(map, VEHICLES_SOURCE_ID, lastVehicleFrameRef.current);
        if (!map.getLayer(VEHICLES_LAYER_ID)) {
          map.addLayer({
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
              "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.9, 14, 1, 17, 1.4],
            },
            // The 3D layer, below, hides them once it has loaded.
            paint: { "icon-opacity": ["case", ["==", ["get", "quality"], "fresh"], 1, 0.5] },
          });
        }

        if (!map.getLayer("bus-vehicles-text-layer")) {
          map.addLayer({
            id: "bus-vehicles-text-layer",
            type: "symbol",
            source: VEHICLES_SOURCE_ID,
            layout: {
              "text-field": ["get", "lineShortName"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 10.5,
              "text-offset": [0, -1.6],
              "text-anchor": "bottom",
            },
            paint: {
              "text-color": "#141414",
              "text-halo-color": "#F6F2E9",
              "text-halo-width": 2,
            },
          });
        }

        // 5. Metro realtime trains
        upsertGeoJsonSource(map, "metro-trains-source", buildFreshMetroTrainsGeoJSON(allMetroTrainsRef.current, Date.now()));
        if (!map.getLayer("metro-trains-layer")) {
          map.addLayer({
            id: "metro-trains-layer",
            type: "circle",
            source: "metro-trains-source",
            paint: {
              "circle-radius": ["interpolate", ["exponential", 1.5], ["zoom"], 10, 4.5, 14, 7, 18, 9],
              "circle-color": [
                "match",
                ["get", "linha"],
                "Ceilândia",
                "#ff6b09",
                "Samambaia",
                "#00b074",
                "#8C8273",
              ],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          });
        }

        if (!map.getLayer("metro-trains-text-layer")) {
          map.addLayer({
            id: "metro-trains-text-layer",
            type: "symbol",
            source: "metro-trains-source",
            layout: {
              "text-field": ["get", "id"],
              "text-font": ["Noto Sans Medium"],
              "text-size": 9,
              "text-anchor": "center",
            },
            paint: {
              "text-color": "#ffffff",
              "text-halo-color": "#000000",
              "text-halo-width": 0.5,
            },
          });
        }

        // 6. Active journey path overlay
        syncJourneyOverlayLayers(map, journeyRef.current, routesRef.current);
        syncJourneyPlaces(map, journeyRef.current, isDark);

        // 7. 3D custom layer always stays on top + flat icons hidden in 3D mode
        ensure3DOnTopRef.current(map);
      });
    },
    [lastVehicleFrameRef],
  );

  // Single style.load listener for the entire map lifecycle.
  useEffect(() => {
    if (!mapInstance) return;
    const handleStyleLoad = () => syncAllLayers(mapInstance);

    if (mapInstance.getStyle()) {
      handleStyleLoad();
    }
    mapInstance.on("style.load", handleStyleLoad);
    return () => {
      mapInstance.off("style.load", handleStyleLoad);
    };
  }, [mapInstance, syncAllLayers]);

  // Incremental updates for route + stops GeoJSON sources.
  useEffect(() => {
    if (!mapInstance || !mapInstance.getStyle()) return;
    safelyRunMapOperation("update-bus-routes-and-stops", () => {
      if (!mapInstance.getLayer(ROUTE_LAYER_ID) || !mapInstance.getLayer(STOPS_LAYER_ID)) {
        syncAllLayers(mapInstance);
        return;
      }
      upsertGeoJsonSource(mapInstance, ROUTE_SOURCE_ID, routeLineFeatures);
      upsertGeoJsonSource(mapInstance, STOPS_SOURCE_ID, routeStopsFeatures);
    });
  }, [mapInstance, routeLineFeatures, routeStopsFeatures, syncAllLayers]);

  useEffect(() => {
    if (!mapInstance?.getSource(METRO_ENTRANCES_SOURCE_ID)) return;
    safelyRunMapOperation("update-metro-entrances", () =>
      upsertGeoJsonSource(mapInstance, METRO_ENTRANCES_SOURCE_ID, metroEntrances),
    );
  }, [mapInstance, metroEntrances]);

  // Incremental theme update for metro station labels (in case style diff didn't trigger style.load).
  useEffect(() => {
    if (!mapInstance || !mapInstance.getStyle() || !mapInstance.getLayer("metro-stations-text-layer")) return;
    const isDark = resolvedTheme === "dark";
    safelyRunMapOperation("update-metro-label-theme", () => {
      mapInstance.setPaintProperty("metro-stations-text-layer", "text-color", isDark ? "#EFE9DC" : "#141414");
      mapInstance.setPaintProperty("metro-stations-text-layer", "text-halo-color", isDark ? "#000000" : "#ffffff");
    });
  }, [mapInstance, resolvedTheme]);

  // Incremental updates for metro trains + 15s expiry sweep without re-rendering TransitShell.
  useEffect(() => {
    if (!mapInstance) return;
    const updateTrainsSource = () => {
      if (!mapInstance.getStyle()) return;
      safelyRunMapOperation("update-metro-trains", () => {
        upsertGeoJsonSource(
          mapInstance,
          "metro-trains-source",
          buildFreshMetroTrainsGeoJSON(allMetroTrainsRef.current, Date.now()),
        );
      });
    };

    updateTrainsSource();

    if (!visible || allMetroTrains.length === 0) return;
    const timer = window.setInterval(updateTrainsSource, 15000);
    return () => window.clearInterval(timer);
  }, [mapInstance, allMetroTrains, visible]);

  // Incremental journey layer update (re-asserts 3D layer on top whenever journey layer is added).
  useEffect(() => {
    if (!mapInstance) return;
    const syncJourney = () => {
      if (!mapInstance.getStyle()) return;
      safelyRunMapOperation("sync-journey-layer", () => {
        const added = syncJourneyOverlayLayers(mapInstance, journey, activeBusRoutesData);
        syncJourneyPlaces(mapInstance, journey, themeRef.current === "dark");
        if (added) {
          ensure3DOnTopRef.current(mapInstance);
        }
      });
    };

    syncJourney();
  }, [mapInstance, journey, activeBusRoutesData]);

  // Bring the chosen stop into view and highlight it.
  useEffect(() => {
    if (!mapInstance || !mapInstance.getStyle()) return;
    safelyRunMapOperation("highlight-selected-stop", () => {
      applyStopSelectionPaint(mapInstance, selectedStopId);
    });
    if (selectedStopId == null) {
      flownToStopRef.current = null;
      return;
    }
    if (flownToStopRef.current === selectedStopId) return;
    const stop = routeStopsFeatures.features.find((f) => Number(f.properties?.stopId) === selectedStopId);
    if (!stop) return;
    flownToStopRef.current = selectedStopId;
    const pad = visibleMapPadding(true, shellRef.current);
    mapInstance.easeTo({
      center: stop.geometry.coordinates as [number, number],
      zoom: Math.max(mapInstance.getZoom(), 15.5),
      offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600,
    });
  }, [mapInstance, selectedStopId, routeStopsFeatures, shellRef]);

  // Non-intrusive fitBounds: only triggers when the active (focusedLine, currentDirectionId) key changes.
  const focusedDirectionId = focusedLine ? (effectiveLineDirections[focusedLine] ?? 0) : 0;
  const focusedRouteData = focusedLine ? activeBusRoutesData[focusedLine] : undefined;

  useEffect(() => {
    if (!focusedLine) {
      lastFittedRouteKeyRef.current = null;
      return;
    }
    if (!mapInstance || journey || selectedStopIdRef.current != null || !focusedRouteData) return;

    const targetKey = `${focusedLine}:${focusedDirectionId}`;
    if (lastFittedRouteKeyRef.current === targetKey) return;

    const direction = focusedRouteData.directions.find((d) => d.directionId === focusedDirectionId);
    if (!direction || !direction.tripDetails) return;

    const coordinates = direction.tripDetails.coordinates.map(([lat, lng]) => latLngToLngLat(lat, lng));
    if (coordinates.length === 0) return;

    lastFittedRouteKeyRef.current = targetKey;
    mapInstance.fitBounds(boundsOf(coordinates), {
      padding: visibleMapPadding(true, shellRef.current),
      maxZoom: 14,
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700,
    });
  }, [mapInstance, focusedLine, focusedDirectionId, focusedRouteData, journey, shellRef]);

  /** Frames the whole journey, with the passenger when they are near it, or only what they do now. */
  const fitJourneyBounds = useCallback(
    (option: JourneyOption, own: LngLat | null, now: LngLat[] | null) => {
      const firstBus = option.legs.find((l) => l.mode === "bus" && l.line);
      if (firstBus?.line) {
        // Mark the focused bus line as already framed so closing the journey never jumps the map.
        lastFittedRouteKeyRef.current = `${firstBus.line.trim()}:${firstBus.directionId ?? 0}`;
      }
      const path = option.legs.flatMap((leg) => legPath(leg, routesRef.current));
      const points = now ?? (own && isNearPath(own, path) ? [...path, own] : path);
      if (points.length === 0 || !mapInstance) return;
      mapInstance.fitBounds(boundsOf(points), {
        padding: visibleMapPadding(false, shellRef.current),
        maxZoom: now ? 16.5 : 15,
        // Tilted, what is near the edges of the bounds falls outside the padding.
        pitch: 0,
        duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600,
      });
    },
    [mapInstance, shellRef],
  );

  const openBusPopup = useCallback(
    (key: string, at?: maplibregl.LngLat) => {
      const now = Date.now();
      const vehicle = vehiclesRef.current.find(
        (v) => `${v.lineShortName}:${v.vehicleId}` === key && positionQuality(v, now) !== "expired",
      );
      if (!mapInstance || !vehicle) return;

      const popup = new MapPopup({ maxWidth: "300px" })
        .setLngLat(at ?? [vehicle.lng, vehicle.lat])
        .setHTML(vehiclePopup(vehicle, now, { canStartRide: canStartRideRef.current }));
      openManagedPopup(mapInstance, popup, "bus", key);

      popup.getElement()?.addEventListener("click", (event) => {
        if (!(event.target instanceof Element) || !event.target.closest(`[${START_RIDE_ATTRIBUTE}]`)) return;
        onOpenRideCandidateRef.current(key);
        popup.remove();
      });
    },
    [mapInstance, openManagedPopup],
  );

  // Interactive layer clicks & hover: registered ONCE per mapInstance (reads pickingRef, includes terminals).
  useEffect(() => {
    if (!mapInstance) return;

    const handleStationClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (pickingRef.current) return;
      const feature = e.features?.[0];
      const code = feature?.properties?.code;
      if (typeof code === "string" && code) {
        onSelectStationRef.current(code);
      }
    };

    const handleStopClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (pickingRef.current) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      const { name, stopId, lineShortName } = feature.properties;
      const parsedStopId = Number(stopId);
      if (typeof lineShortName === "string" && Number.isFinite(parsedStopId)) {
        onSelectStopRef.current(parsedStopId, lineShortName);
      }
      const popup = new MapPopup({ closeButton: false }).setLngLat(e.lngLat).setText(String(name ?? "Parada"));
      openManagedPopup(mapInstance, popup, "stop");
    };

    const handleBusVehicleClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (pickingRef.current) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      openBusPopup(`${feature.properties.lineShortName}:${feature.properties.vehicleId}`, e.lngLat);
    };

    const handleMetroTrainClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (pickingRef.current) return;
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      const { id, linha, sentido, destino_final, nextStationCode, minutesToArrival } = feature.properties;
      const minutes = Number(minutesToArrival);
      const hasMinutes = minutesToArrival != null && minutesToArrival !== "" && Number.isFinite(minutes);
      const etaBadge =
        hasMinutes && minutes === 0
          ? `<span class="inline-flex items-center gap-1.5 rounded-full bg-cta/25 px-2.5 py-0.5 text-[11px] font-semibold text-foreground"><span class="h-1.5 w-1.5 rounded-full bg-cta" aria-hidden="true"></span>Na estação</span>`
          : hasMinutes
            ? `<span class="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-foreground dark:bg-white/12">Chega em ${escapeHtml(minutes)} min</span>`
            : `<span class="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12">Previsão indisponível</span>`;

      const popup = new MapPopup({ closeButton: false, maxWidth: "300px" }).setLngLat(e.lngLat).setHTML(`
        <div class="min-w-[216px] max-w-[260px] p-1 text-foreground">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-bold leading-tight tabular-nums">Trem ${escapeHtml(id)}</div>
            <span class="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12">${escapeHtml(linha)}</span>
          </div>
          <div class="mt-2 space-y-1 rounded-xl bg-foreground/[0.06] px-2.5 py-2 text-xs dark:bg-white/[0.08]">
            <div><span class="text-foreground/75">Sentido:</span> <span class="font-medium text-foreground">${escapeHtml(sentido)}</span></div>
            <div><span class="text-foreground/75">Destino:</span> <span class="font-medium text-foreground">${escapeHtml(destino_final)}</span></div>
            <div><span class="text-foreground/75">Próxima:</span> <span class="font-medium text-foreground">${escapeHtml(METRO_STATIONS_MAP[nextStationCode]?.name)}</span></div>
          </div>
          <div class="mt-2 flex items-center justify-between gap-2">${etaBadge}</div>
          <div class="mt-1.5 text-[11px] text-foreground/75">Posição estimada pela previsão de chegada.</div>
        </div>
      `);
      openManagedPopup(mapInstance, popup, "train");
    };

    const handleMouseEnter = () => {
      if (!pickingRef.current) {
        mapInstance.getCanvas().style.cursor = "pointer";
      }
    };
    const handleMouseLeave = () => {
      if (!pickingRef.current) {
        mapInstance.getCanvas().style.cursor = "";
      }
    };

    mapInstance.on("click", "metro-stations-layer", handleStationClick);
    mapInstance.on("click", STOPS_LAYER_ID, handleStopClick);
    mapInstance.on("click", STOPS_EDGE_LAYER_ID, handleStopClick);
    mapInstance.on("click", VEHICLES_LAYER_ID, handleBusVehicleClick);
    mapInstance.on("click", "metro-trains-layer", handleMetroTrainClick);

    for (const layer of INTERACTIVE_LAYERS) {
      mapInstance.on("mouseenter", layer, handleMouseEnter);
      mapInstance.on("mouseleave", layer, handleMouseLeave);
    }

    return () => {
      activePopupRef.current?.popup.remove();
      activePopupRef.current = null;

      mapInstance.off("click", "metro-stations-layer", handleStationClick);
      mapInstance.off("click", STOPS_LAYER_ID, handleStopClick);
      mapInstance.off("click", STOPS_EDGE_LAYER_ID, handleStopClick);
      mapInstance.off("click", VEHICLES_LAYER_ID, handleBusVehicleClick);
      mapInstance.off("click", "metro-trains-layer", handleMetroTrainClick);

      for (const layer of INTERACTIVE_LAYERS) {
        mapInstance.off("mouseenter", layer, handleMouseEnter);
        mapInstance.off("mouseleave", layer, handleMouseLeave);
      }
    };
  }, [mapInstance, openBusPopup, openManagedPopup]);

  // Map-tap picking for journey origin/destination and saved Casa/Trabalho shortcuts.
  useEffect(() => {
    if (!mapInstance || !picking) return;
    const handlePick = (event: maplibregl.MapMouseEvent) => {
      const label =
        picking === "origin"
          ? "Origem escolhida no mapa"
          : picking === "destination"
            ? "Destino escolhido no mapa"
            : picking === "saved-home"
              ? "Casa (marcada no mapa)"
              : "Trabalho (marcado no mapa)";
      const place: Place = {
        name: label,
        lat: event.lngLat.lat,
        lng: event.lngLat.lng,
        kind: "address",
      };
      if (picking === "saved-home") {
        saveSavedPlace("home", place);
      } else if (picking === "saved-work") {
        saveSavedPlace("work", place);
      }
      onCompletePickingRef.current(place);
    };

    mapInstance.getCanvas().style.cursor = "crosshair";
    mapInstance.on("click", handlePick);
    return () => {
      mapInstance.off("click", handlePick);
      mapInstance.getCanvas().style.cursor = "";
    };
  }, [mapInstance, picking]);

  return {
    syncBusPopupPosition,
    refreshBusPopupHtml,
    fitJourneyBounds,
    openManagedPopup,
    openBusPopup,
    closePopupByKind,
  };
}
