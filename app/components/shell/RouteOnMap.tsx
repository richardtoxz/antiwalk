"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import { LocateFixed } from "lucide-react";
import { useOwnPosition } from "@/lib/hooks/useWalkRemaining";
import type { LngLat } from "@/lib/geo/route-geometry";
import { safelyRunMapOperation, upsertGeoJsonSource } from "@/lib/map/features";
import { movedInView, stagePoints, type JourneyStage } from "@/lib/navigation/journey-map";
import type { JourneyOption } from "@/lib/transport/journeys";
import type { SnapPoint } from "../sheet/useDraggableSheet";

const SOURCE = "own-position";
const LAYER = "own-position-dot";
/** Until the card, or the bar of the browser, has finished moving out of the way. */
const SETTLE_MS = 350;

/**
 * Keeps a route framed in the free part of the map, with the passenger in it: all of it while they
 * choose, and what they do now once they follow it. Moving the map by hand stops it until they ask.
 */
export default function RouteOnMap({
  map,
  journey,
  stage,
  bus,
  asked,
  active,
  cardSnap,
  fit,
}: {
  map: maplibregl.Map;
  journey: JourneyOption;
  /** What the passenger does now, while following the journey. */
  stage: JourneyStage | null;
  /** Where their bus is. */
  bus: LngLat | null;
  asked: boolean;
  /** Nothing else is using the map. */
  active: boolean;
  cardSnap: SnapPoint;
  fit: (journey: JourneyOption, own: LngLat | null, now: LngLat[] | null) => void;
}) {
  const { position } = useOwnPosition(true, asked);
  const own = useMemo<LngLat | null>(() => position && [position.lng, position.lat], [position]);

  useEffect(() => {
    const draw = () =>
      safelyRunMapOperation("own-position", () => {
        const data: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: own ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: own } }] : [],
        };
        upsertGeoJsonSource(map, SOURCE, data);
        if (map.getLayer(LAYER)) return map.moveLayer(LAYER);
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
  }, [map, own]);

  useEffect(() => {
    const pitch = map.getPitch();
    return () =>
      safelyRunMapOperation("remove-own-position", () => {
        if (map.getLayer(LAYER)) map.removeLayer(LAYER);
        if (map.getSource(SOURCE)) map.removeSource(SOURCE);
        // Routes are framed from above; the lines go back to how the passenger had the map.
        if (map.getPitch() === 0 && pitch > 0) map.easeTo({ pitch, duration: 300 });
      });
  }, [map]);

  // Moving the map by hand holds for what was on it: another route, or coming back to this one, is framed again.
  const view = useMemo(() => ({ journey, following: stage !== null, active }), [journey, stage, active]);
  const [movedOn, setMovedOn] = useState<object | null>(null);
  const moved = movedOn === view;
  useEffect(() => {
    const onMove = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) setMovedOn(view);
    };
    map.on("movestart", onMove);
    return () => {
      map.off("movestart", onMove);
    };
  }, [map, view]);

  const now = useMemo(() => stage && stagePoints(stage, own, bus), [stage, own, bus]);
  const latest = useRef({ own, now });
  const framed = useRef<LngLat[]>([]);
  useEffect(() => {
    latest.current = { own, now };
  }, [own, now]);
  const frame = useCallback(() => {
    framed.current = latest.current.now ?? [];
    fit(journey, latest.current.own, latest.current.now);
  }, [fit, journey]);

  // Another route, another step, or the card in another place.
  const hasOwn = own !== null;
  useEffect(() => {
    if (!active || moved || cardSnap === "full") return;
    const timer = setTimeout(frame, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [active, moved, cardSnap, view, hasOwn, frame]);

  // The passenger or their bus moved.
  useEffect(() => {
    if (!active || moved || cardSnap === "full" || !now || !framed.current.length || !movedInView(framed.current, now)) return;
    frame();
  }, [active, moved, cardSnap, now, frame]);

  // The bar of the browser came in or out, or the phone was turned.
  useEffect(() => {
    if (!active || moved) return;
    let timer: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(frame, SETTLE_MS);
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [active, moved, frame]);

  if (!active || !moved) return null;
  return (
    <button
      type="button"
      onClick={() => setMovedOn(null)}
      className="glass-bar glass-interactive fixed left-1/2 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)] z-20 flex min-h-11 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-6 md:top-auto"
    >
      <LocateFixed className="h-4 w-4" aria-hidden />
      {stage ? "Voltar à etapa" : "Ver a rota toda"}
    </button>
  );
}
