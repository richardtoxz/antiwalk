"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as GeoJSON from "geojson";
import type * as maplibregl from "maplibre-gl";
import { LocateFixed } from "lucide-react";
import { useOwnPosition } from "@/lib/hooks/useWalkRemaining";
import type { LngLat } from "@/lib/geo/route-geometry";
import { safelyRunMapOperation, upsertGeoJsonSource } from "@/lib/map/features";
import { needsFraming, stagePoints, type Framing, type JourneyStage } from "@/lib/navigation/journey-map";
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
        if (map.getPitch() === 0 && pitch > 0) map.easeTo({ pitch, duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300 });
      });
  }, [map]);

  // Moving the map by hand holds until they ask, whatever step comes next. Another route, or coming back to this one, is framed again.
  const following = stage !== null;
  const view = useMemo(() => ({ journey, following, active }), [journey, following, active]);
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

  const located = own !== null;
  const latest = useRef<{ own: LngLat | null; framing: Framing } | null>(null);
  const framed = useRef<Framing | null>(null);
  const frame = useCallback(() => {
    if (!latest.current) return;
    const { own, framing } = latest.current;
    // Under the open card there is no map to see: it is framed once the card comes down.
    if (framing.cardSnap === "full") return void (framed.current = null);
    framed.current = framing;
    fit(framing.journey, own, framing.points);
  }, [fit]);

  // One movement for all that changes together: the route, the step, the card, the passenger and their bus.
  useEffect(() => {
    const framing = { journey, stage, cardSnap, located, points: stage && stagePoints(stage, own, bus) };
    latest.current = { own, framing };
    if (!active || moved) return void (framed.current = null);
    if (cardSnap === "full" || !needsFraming(framed.current, framing)) return;
    const timer = setTimeout(frame, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [journey, stage, cardSnap, located, own, bus, active, moved, frame]);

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
      className="glass-bar glass-interactive in-data-[map-room=none]:invisible fixed left-1/2 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)] z-20 flex min-h-11 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-6 md:top-auto"
    >
      <LocateFixed className="h-4 w-4" aria-hidden />
      {stage ? "Voltar à etapa" : "Ver a rota toda"}
    </button>
  );
}
