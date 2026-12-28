"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import { safelyRunMapOperation, VEHICLES_LAYER_ID } from "@/lib/map/features";
import {
  clearSlow3D,
  isMarkedSlow,
  markSlow3D,
  readBusRenderMode,
  resolveUses3D,
  writeBusRenderMode,
  type BusRenderMode,
} from "@/lib/map/render-mode";
import type { Stop3D, Transit3DLayer, Vehicle3D } from "@/lib/map/transit-3d-layer";
import { bearing, locateOnLine, type LngLat } from "@/lib/map/vehicle-motion";

export const TRANSIT_3D_LAYER_ID = "transit-3d-layer";
const BUS_MODE_EVENT = "antiwalk-bus-mode";

// In-memory fallback so slow-3D detection and mode changes still work when localStorage is blocked.
let sessionSlow3D = false;
let sessionBusMode: BusRenderMode | null = null;

function subscribeBusMode(notify: () => void) {
  window.addEventListener(BUS_MODE_EVENT, notify);
  return () => window.removeEventListener(BUS_MODE_EVENT, notify);
}

function readEffectiveBusMode(): BusRenderMode {
  return sessionBusMode ?? readBusRenderMode();
}

function getServerBusMode(): BusRenderMode {
  return "auto";
}

function readSlow3DActive(): boolean {
  return sessionSlow3D || isMarkedSlow();
}

function readSlow3DOnServer(): boolean {
  return false;
}

// Flat icons stay in place (they keep the click target); in 3D mode they are fully transparent.
function setVehicleIconsHidden(map: maplibregl.Map, hidden: boolean) {
  if (!map.getStyle() || !map.getLayer(VEHICLES_LAYER_ID)) return;
  safelyRunMapOperation("toggle-2d-vehicle-icons", () => {
    map.setPaintProperty(
      VEHICLES_LAYER_ID,
      "icon-opacity",
      hidden ? 0 : ["case", ["==", ["get", "quality"], "fresh"], 1, 0.5],
    );
  });
}

export function useTransit3DLayer({
  mapInstance,
  lineOpen,
  routeLineFeatures,
  routeStopsFeatures,
  lastVehicleFrameRef,
  toVehicles3DRef,
}: {
  mapInstance: maplibregl.Map | null;
  /** Whether any line is open: without one there is nothing to draw in 3D. */
  lineOpen: boolean;
  routeLineFeatures: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  routeStopsFeatures: GeoJSON.FeatureCollection<GeoJSON.Point>;
  lastVehicleFrameRef: React.RefObject<GeoJSON.FeatureCollection<GeoJSON.Point>>;
  toVehicles3DRef: React.RefObject<(collection: GeoJSON.FeatureCollection<GeoJSON.Point>) => Vehicle3D[]>;
}) {
  const busMode = useSyncExternalStore(subscribeBusMode, readEffectiveBusMode, getServerBusMode);
  const slow3DActive = useSyncExternalStore(subscribeBusMode, readSlow3DActive, readSlow3DOnServer);
  const capable3D = useSyncExternalStore(subscribeBusMode, () => resolveUses3D(busMode), () => false);
  const use3D = capable3D && !(busMode === "auto" && slow3DActive);

  // The 3D code is large: it loads with the first line, and stays for the next ones.
  const [needed, setNeeded] = useState(lineOpen);
  if (lineOpen && !needed) setNeeded(true);

  const transit3DRef = useRef<Transit3DLayer | null>(null);
  const stops3DRef = useRef<Stop3D[]>([]);
  const watchFrameRateRef = useRef(false);
  const use3DRef = useRef(use3D);

  useEffect(() => {
    use3DRef.current = use3D;
  }, [use3D]);

  // Separate effect for frame-rate watching so changing busMode never tears down an active 3D layer.
  useEffect(() => {
    watchFrameRateRef.current = use3D && busMode === "auto";
  }, [use3D, busMode]);

  const changeBusMode = useCallback((mode: BusRenderMode) => {
    sessionBusMode = mode;
    writeBusRenderMode(mode);
    window.dispatchEvent(new Event(BUS_MODE_EVENT));
  }, []);

  const markSlow3DRuntime = useCallback(() => {
    sessionSlow3D = true;
    markSlow3D();
    window.dispatchEvent(new Event(BUS_MODE_EVENT));
  }, []);

  const resetSlow3D = useCallback(() => {
    sessionSlow3D = false;
    clearSlow3D();
    window.dispatchEvent(new Event(BUS_MODE_EVENT));
  }, []);

  /**
   * Called by the single style.load coordinator (and on initial layer attach) to guarantee the
   * 3D custom layer sits above all 2D layers and 2D flat bus icons stay hidden.
   */
  const ensureLayerOnTop = useCallback((map: maplibregl.Map) => {
    const layer = transit3DRef.current;
    if (!use3DRef.current || !layer || !map.getStyle()) return;
    safelyRunMapOperation("ensure-transit-3d-layer", () => {
      if (!map.getLayer(TRANSIT_3D_LAYER_ID)) {
        map.addLayer(layer);
      } else {
        map.moveLayer(TRANSIT_3D_LAYER_ID);
      }
      setVehicleIconsHidden(map, true);
    });
  }, []);

  useEffect(() => {
    if (!mapInstance || !use3D || !needed) return;
    let cancelled = false;
    let layer: Transit3DLayer | null = null;

    import("@/lib/map/transit-3d-layer")
      .then(({ createTransit3DLayer }) => {
        if (cancelled) return;
        layer = createTransit3DLayer(TRANSIT_3D_LAYER_ID);
        transit3DRef.current = layer;
        ensureLayerOnTop(mapInstance);
        layer.setVehicles(toVehicles3DRef.current(lastVehicleFrameRef.current));
        layer.setStops(stops3DRef.current);
      })
      .catch((error) => {
        console.error("[map] Failed to load 3D transit layer", error);
      });

    return () => {
      cancelled = true;
      transit3DRef.current = null;
      safelyRunMapOperation("cleanup-transit-3d-layer", () => {
        if (!mapInstance.getStyle()) return;
        if (mapInstance.getLayer(TRANSIT_3D_LAYER_ID)) {
          mapInstance.removeLayer(TRANSIT_3D_LAYER_ID);
        }
        setVehicleIconsHidden(mapInstance, false);
      });
      layer?.releaseGPUResources();
    };
  }, [mapInstance, use3D, needed, ensureLayerOnTop, lastVehicleFrameRef, toVehicles3DRef]);

  useEffect(() => {
    if (!mapInstance || !use3D) return;
    // Tilting is what shows the models in 3D; it stays off in light mode.
    safelyRunMapOperation("enable-3d-camera", () => {
      mapInstance.dragRotate.enable();
      mapInstance.touchZoomRotate.enableRotation();
      mapInstance.touchPitch.enable();
      if (mapInstance.getPitch() < 30) {
        mapInstance.easeTo({
          pitch: 45,
          duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600,
        });
      }
    });

    return () => {
      safelyRunMapOperation("disable-3d-camera", () => {
        mapInstance.dragRotate.disable();
        mapInstance.touchZoomRotate.disableRotation();
        mapInstance.touchPitch.disable();
        mapInstance.easeTo({ pitch: 0, bearing: 0, duration: 0 });
      });
    };
  }, [mapInstance, use3D]);

  // Stops for the 3D layer, oriented by the route's direction at each stop.
  useEffect(() => {
    const routes = new Map<string, LngLat[]>();
    for (const feature of routeLineFeatures.features) {
      routes.set(String(feature.properties?.lineShortName), feature.geometry.coordinates as LngLat[]);
    }
    stops3DRef.current = routeStopsFeatures.features.map((feature, index) => {
      const point = feature.geometry.coordinates as LngLat;
      const line = routes.get(String(feature.properties?.lineShortName));
      const at = line ? locateOnLine(line, point) : null;
      const heading = line && at ? bearing(line[at.index], line[at.index + 1]) : 0;
      return {
        key: `${feature.properties?.lineShortName}:${feature.properties?.stopId}:${index}`,
        lng: point[0],
        lat: point[1],
        heading,
        name: String(feature.properties?.name ?? "Parada"),
      };
    });
    transit3DRef.current?.setStops(stops3DRef.current);
  }, [routeStopsFeatures, routeLineFeatures]);

  return {
    busMode,
    changeBusMode,
    use3D,
    slow3DActive,
    markSlow3DRuntime,
    resetSlow3D,
    transit3DRef,
    watchFrameRateRef,
    ensureLayerOnTop,
  };
}
