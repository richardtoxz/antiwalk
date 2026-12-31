"use client";

import { useEffect, type RefObject } from "react";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import { useOwnPosition } from "@/lib/hooks/useWalkRemaining";
import { safelyRunMapOperation, upsertGeoJsonSource } from "@/lib/map/features";

const SOURCE = "own-position";
const LAYER = "own-position-dot";

/** The passenger on the map while a route is on it. The button of the map also shows them, but moves the map to follow. */
export default function OwnPosition({
  map,
  asked,
  positionRef,
}: {
  map: maplibregl.Map;
  asked: boolean;
  /** Read when the route is framed, so that the passenger is in it. */
  positionRef: RefObject<{ lat: number; lng: number } | null>;
}) {
  const { position } = useOwnPosition(true, asked);

  useEffect(() => {
    positionRef.current = position;
    const draw = () =>
      safelyRunMapOperation("own-position", () => {
        const data: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: position
            ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [position.lng, position.lat] } }]
            : [],
        };
        upsertGeoJsonSource(map, SOURCE, data);
        if (map.getLayer(LAYER)) return;
        map.addLayer({
          id: LAYER,
          type: "circle",
          source: SOURCE,
          paint: {
            "circle-radius": 7,
            "circle-color": "#2563eb",
            "circle-stroke-width": 3,
            "circle-stroke-color": "#ffffff",
          },
        });
      });
    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, position, positionRef]);

  useEffect(
    () => () => {
      positionRef.current = null;
      safelyRunMapOperation("remove-own-position", () => {
        if (map.getLayer(LAYER)) map.removeLayer(LAYER);
        if (map.getSource(SOURCE)) map.removeSource(SOURCE);
      });
    },
    [map, positionRef],
  );

  return null;
}
