"use client";

import { useEffect, useRef } from "react";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import { busIconId } from "@/lib/map/bus-icon";
import { createVehicleFeatureCollection, VEHICLES_SOURCE_ID } from "@/lib/map/features";
import type { Transit3DLayer, Vehicle3D } from "@/lib/map/transit-3d-layer";
import {
  distanceMeters,
  easeOut,
  pathBetween,
  pointAlongPrepared,
  preparePath,
  snapToRoute,
  type LngLat,
  type PreparedPath,
  type RouteSnap,
} from "@/lib/map/vehicle-motion";
import { positionQuality } from "@/lib/transport/quality";
import type { BusRouteDetailsResponse, BusVehicle } from "@/lib/transport/types";

export type DirectionalBusVehicle = BusVehicle & {
  lineShortName: string;
  tripId: string | number;
};

interface ShownVehiclePosition {
  point: LngLat;
  heading: number;
  snap: RouteSnap | null;
  routeSig: string;
}

interface AnimationPlan {
  key: string;
  feature: GeoJSON.Feature<GeoJSON.Point>;
  prepared: PreparedPath;
  moving: boolean;
  startHeading: number | undefined;
  finalHeading: number;
  snap: RouteSnap | null;
  routeSig: string;
}

const THROTTLE_MS = 900;
const ANIMATION_DURATION_MS = 1600;
const TWO_D_SYNC_INTERVAL_IN_3D_MS = 250; // ~4Hz for hidden click targets while 3D animates at 60fps

export function useVehicleAnimation({
  mapInstance,
  directionMatchedVehicles,
  activeBusRoutesData,
  routeLineFeatures,
  use3D,
  visible,
  transit3DRef,
  watchFrameRateRef,
  onSlow3D,
  lastVehicleFrameRef,
  toVehicles3DRef,
  onBusPositionFrame,
  onFreshnessTick,
}: {
  mapInstance: maplibregl.Map | null;
  directionMatchedVehicles: DirectionalBusVehicle[];
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>;
  routeLineFeatures: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  use3D: boolean;
  visible: boolean;
  transit3DRef: React.RefObject<Transit3DLayer | null>;
  watchFrameRateRef: React.RefObject<boolean>;
  onSlow3D: () => void;
  lastVehicleFrameRef: React.RefObject<GeoJSON.FeatureCollection<GeoJSON.Point>>;
  toVehicles3DRef: React.RefObject<(collection: GeoJSON.FeatureCollection<GeoJSON.Point>) => Vehicle3D[]>;
  onBusPositionFrame: (positions: Map<string, { point: LngLat; heading: number }>) => void;
  onFreshnessTick: () => void;
}) {
  const vehiclePositionsRef = useRef(new Map<string, ShownVehiclePosition>());
  const lastThrottleTimeRef = useRef(0);
  const lastRouteLinesRef = useRef(routeLineFeatures);
  const throttleTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const cleanupVisRef = useRef<(() => void) | null>(null);

  const use3DRef = useRef(use3D);
  const visibleRef = useRef(visible);
  const onSlow3DRef = useRef(onSlow3D);
  const onBusPositionFrameRef = useRef(onBusPositionFrame);
  const onFreshnessTickRef = useRef(onFreshnessTick);
  const vehiclesRef = useRef(directionMatchedVehicles);
  const routesDataRef = useRef(activeBusRoutesData);
  const routeLinesRef = useRef(routeLineFeatures);

  useEffect(() => {
    use3DRef.current = use3D;
  }, [use3D]);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  useEffect(() => {
    onSlow3DRef.current = onSlow3D;
  }, [onSlow3D]);
  useEffect(() => {
    onBusPositionFrameRef.current = onBusPositionFrame;
  }, [onBusPositionFrame]);
  useEffect(() => {
    onFreshnessTickRef.current = onFreshnessTick;
  }, [onFreshnessTick]);
  useEffect(() => {
    vehiclesRef.current = directionMatchedVehicles;
  }, [directionMatchedVehicles]);
  useEffect(() => {
    routesDataRef.current = activeBusRoutesData;
  }, [activeBusRoutesData]);
  useEffect(() => {
    routeLinesRef.current = routeLineFeatures;
  }, [routeLineFeatures]);

  // Slide each bus from where it is drawn to its new position, along the route when possible.
  useEffect(() => {
    if (!mapInstance) return;

    const cancelActiveAnimation = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      cleanupVisRef.current?.();
      cleanupVisRef.current = null;
    };

    const runAnimation = () => {
      cancelActiveAnimation();
      const now = Date.now();
      const liveVehicles = vehiclesRef.current.filter((v) => positionQuality(v, now) !== "expired");
      const featureCollection = createVehicleFeatureCollection(liveVehicles, routesDataRef.current, now);

      const routes = new Map<string, { coords: LngLat[]; sig: string }>();
      for (const feature of routeLinesRef.current.features) {
        const lineName = String(feature.properties?.lineShortName ?? "");
        const dirId = String(feature.properties?.directionId ?? "");
        routes.set(lineName, {
          coords: feature.geometry.coordinates as LngLat[],
          sig: `${lineName}:${dirId}`,
        });
      }

      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const shown = vehiclePositionsRef.current;

      const plans: AnimationPlan[] = featureCollection.features.map((feature) => {
        const lineName = String(feature.properties?.lineShortName ?? "");
        const key = `${lineName}:${feature.properties?.vehicleId}`;
        const routeEntry = routes.get(lineName);
        const line = routeEntry?.coords;
        const routeSig = routeEntry?.sig ?? lineName;
        const previous = shown.get(key);
        const sameRoute = previous?.routeSig === routeSig;

        const coord = feature.geometry.coordinates as LngLat;
        const snap = line
          ? snapToRoute(line, coord, { previousAlong: sameRoute ? previous?.snap?.along : undefined })
          : null;

        let target = snap?.point ?? coord;
        let finalHeading = snap?.heading ?? Number(feature.properties?.heading ?? 0);
        let nextSnap = snap;

        // A fix slightly behind where the bus is drawn is GPS jitter: hold it rather than turn back.
        if (
          sameRoute &&
          snap &&
          previous?.snap &&
          snap.along < previous.snap.along &&
          previous.snap.along - snap.along < 50
        ) {
          target = previous.point;
          finalHeading = previous.heading;
          nextSnap = previous.snap;
        }

        // New buses and long jumps appear in place instead of sweeping across the map.
        const rawPath =
          !previous || reduceMotion || distanceMeters(previous.point, target) > 1500
            ? [target]
            : pathBetween(line, previous.point, target, {
                fromSnap: sameRoute ? previous.snap : null,
                toSnap: nextSnap,
              });

        const prepared = preparePath(rawPath);
        return {
          key,
          feature,
          prepared,
          moving: prepared.points.length > 1 && prepared.totalLength > 0,
          startHeading: previous?.heading,
          finalHeading,
          snap: nextSnap,
          routeSig,
        };
      });

      const buildFrame = (k: number): GeoJSON.FeatureCollection<GeoJSON.Point> => {
        const nextShown = new Map<string, ShownVehiclePosition>();
        const popupPositions = new Map<string, { point: LngLat; heading: number }>();

        const features = plans.map((plan) => {
          const at = pointAlongPrepared(plan.prepared, k);
          const heading = k >= 1 ? plan.finalHeading : (at.heading ?? plan.startHeading ?? plan.finalHeading);
          nextShown.set(plan.key, {
            point: at.point,
            heading,
            snap: plan.snap,
            routeSig: plan.routeSig,
          });
          popupPositions.set(plan.key, { point: at.point, heading });
          return {
            ...plan.feature,
            geometry: { type: "Point" as const, coordinates: at.point },
            properties: {
              ...plan.feature.properties,
              heading,
              icon: busIconId(String(plan.feature.properties?.color ?? "#F5A300")),
            },
          };
        });

        vehiclePositionsRef.current = nextShown;
        onBusPositionFrameRef.current(popupPositions);
        const collection: GeoJSON.FeatureCollection<GeoJSON.Point> = {
          type: "FeatureCollection",
          features,
        };
        lastVehicleFrameRef.current = collection;
        return collection;
      };

      const pushFrame = (k: number, sync2DSource: boolean) => {
        const data = buildFrame(k);
        if (sync2DSource && mapInstance.getStyle()) {
          const source = mapInstance.getSource(VEHICLES_SOURCE_ID) as GeoJSONSource | undefined;
          source?.setData(data);
        }
        transit3DRef.current?.setVehicles(toVehicles3DRef.current(data));
      };

      const hasMoving = plans.some((plan) => plan.moving);
      if (!hasMoving) {
        pushFrame(1, true);
        return;
      }

      const startedAt = performance.now();
      let last2DSyncAt = -Infinity;
      let frames = 0;
      let hiddenDuringWindow = document.hidden || !visibleRef.current;

      const handleVisibilityChange = () => {
        if (document.hidden) hiddenDuringWindow = true;
      };
      document.addEventListener("visibilitychange", handleVisibilityChange);
      cleanupVisRef.current = () => {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      };

      const step = (time: number) => {
        if (document.hidden || !visibleRef.current) {
          hiddenDuringWindow = true;
        }
        const k = Math.min(1, (time - startedAt) / ANIMATION_DURATION_MS);
        const isStart = frames === 0;
        const isEnd = k >= 1;
        const shouldSync2D =
          !use3DRef.current || isStart || isEnd || time - last2DSyncAt >= TWO_D_SYNC_INTERVAL_IN_3D_MS;

        if (shouldSync2D) {
          last2DSyncAt = time;
        }

        pushFrame(easeOut(k), shouldSync2D);
        frames++;

        if (!isEnd) {
          rafRef.current = requestAnimationFrame(step);
        } else {
          rafRef.current = null;
          cleanupVisRef.current?.();
          cleanupVisRef.current = null;

          // Only judge 3D FPS if the tab stayed visible for the entire animation window.
          if (
            watchFrameRateRef.current &&
            !hiddenDuringWindow &&
            visibleRef.current &&
            !document.hidden &&
            frames < (ANIMATION_DURATION_MS / 1000) * 22
          ) {
            onSlow3DRef.current();
          }
        }
      };

      rafRef.current = requestAnimationFrame(step);
    };

    const now = Date.now();
    const elapsed = now - lastThrottleTimeRef.current;
    const routesChanged = lastRouteLinesRef.current !== routeLineFeatures;
    lastRouteLinesRef.current = routeLineFeatures;

    if (throttleTimerRef.current !== null) {
      window.clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }

    if (routesChanged || elapsed >= THROTTLE_MS) {
      lastThrottleTimeRef.current = now;
      runAnimation();
    } else {
      const remaining = THROTTLE_MS - elapsed;
      throttleTimerRef.current = window.setTimeout(() => {
        throttleTimerRef.current = null;
        lastThrottleTimeRef.current = Date.now();
        runAnimation();
      }, remaining);
    }

    return () => {
      if (throttleTimerRef.current !== null) {
        window.clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      cancelActiveAnimation();
    };
  }, [mapInstance, directionMatchedVehicles, routeLineFeatures, activeBusRoutesData, lastVehicleFrameRef, toVehicles3DRef, transit3DRef, watchFrameRateRef]);

  // Periodically refresh vehicle freshness/expiration on the map without re-rendering TransitShell.
  useEffect(() => {
    if (!mapInstance || !visible || directionMatchedVehicles.length === 0) return;

    const timer = window.setInterval(() => {
      if (!mapInstance.getStyle()) return;
      const now = Date.now();
      const currentFeatures = lastVehicleFrameRef.current.features;
      const liveFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
      let changed = false;

      for (const feature of currentFeatures) {
        const observedAt = feature.properties?.observedAt as string | null | undefined;
        const quality = positionQuality({ observedAt }, now);
        if (quality === "expired") {
          changed = true;
          continue;
        }
        if (quality !== feature.properties?.quality) {
          changed = true;
          liveFeatures.push({
            ...feature,
            properties: { ...feature.properties, quality },
          });
        } else {
          liveFeatures.push(feature);
        }
      }

      if (changed) {
        const nextCollection: GeoJSON.FeatureCollection<GeoJSON.Point> = {
          type: "FeatureCollection",
          features: liveFeatures,
        };
        lastVehicleFrameRef.current = nextCollection;
        const source = mapInstance.getSource(VEHICLES_SOURCE_ID) as GeoJSONSource | undefined;
        source?.setData(nextCollection);
        transit3DRef.current?.setVehicles(toVehicles3DRef.current(nextCollection));
      }

      onFreshnessTickRef.current();
    }, 15000);

    return () => window.clearInterval(timer);
  }, [mapInstance, visible, directionMatchedVehicles.length, lastVehicleFrameRef, toVehicles3DRef, transit3DRef]);
}
