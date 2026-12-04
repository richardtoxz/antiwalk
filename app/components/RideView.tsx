"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import { LocateFixed, ShieldCheck } from "lucide-react";
import { busIconId } from "@/lib/map/bus-icon";
import { safelyRunMapOperation, upsertGeoJsonSource } from "@/lib/map/features";
import { easeOut, pathBetween, pointAlong, snapToRoute, type LngLat } from "@/lib/map/vehicle-motion";
import { positionAgeLabel } from "@/lib/transport/quality";
import { RIDE_TOKEN_PATTERN, remainingText, rideHeadline, ridePositionNote } from "@/lib/transport/rides";
import type { BusVehicle } from "@/lib/transport/types";
import { useRide } from "@/lib/transport/use-ride";
import { useVisibleClock } from "@/lib/transport/visibility";
import LineChip from "./LineChip";
import MapView from "./Map";

const ROUTE_SOURCE = "ride-route-source";
const STOP_SOURCE = "ride-stop-source";
const BUS_SOURCE = "ride-bus-source";
const ROUTE_LAYER = "ride-route-layer";
const STOP_LAYER = "ride-stop-layer";
const STOP_LABEL_LAYER = "ride-stop-label-layer";
const BUS_LAYER = "ride-bus-layer";
const MOVE_MS = 1200;
const PRIMARY = "glass-interactive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const SECONDARY = "glass-interactive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-foreground/18 bg-background/60 px-4 text-sm font-semibold text-foreground hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

interface Shown {
  point: LngLat;
  heading: number;
  along?: number;
}

function busFrame(shown: Shown | null, color: string): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: shown ? [{ type: "Feature", geometry: { type: "Point", coordinates: shown.point }, properties: { heading: shown.heading, icon: busIconId(color) } }] : [],
  };
}

// Room the card takes over the map, so framing keeps the bus and the stop out from under it.
function cardPadding(card: HTMLElement | null) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const box = card?.getBoundingClientRect();
  if (vw >= 768) {
    const left = Math.min((box?.right ?? 408) + 40, Math.max(40, vw - 220));
    return { top: 60, bottom: 60, left, right: 60 };
  }
  const bottom = Math.min((box ? vh - box.top : 260) + 32, Math.max(60, vh - 180));
  return { top: 68, bottom, left: 40, right: 72 };
}

function RideStatusPill({ active, label }: { active: boolean; label: string }) {
  return active ? (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cta/25 px-2.5 py-1 text-xs font-semibold text-foreground">
      <span className="relative flex h-2 w-2" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta opacity-75 motion-reduce:hidden" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-cta" />
      </span>
      {label}
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.08] px-2.5 py-1 text-xs font-medium text-foreground/80 dark:bg-white/12">
      <span className="h-1.5 w-1.5 rounded-full bg-foreground/50" aria-hidden />
      {label}
    </span>
  );
}

/** The page a shared ride's link opens: the bus on its route, live, and when it reaches the stop. */
export default function RideView({ token }: { token: string }) {
  const valid = RIDE_TOKEN_PATTERN.test(token);
  const live = useRide(valid ? token : null);
  const state = valid ? live : { kind: "missing" as const };
  const now = useVisibleClock(5000);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const ride = state.kind === "ready" ? state.ride : null;
  const trip = state.kind === "ready" ? state.trip : null;
  const line = useMemo(() => trip?.coordinates.map(([lat, lng]) => [lng, lat] as LngLat) ?? [], [trip]);
  const color = ride?.color ?? "#F5A300";
  const stop = ride?.alightStop ?? null;
  const stopLng = stop?.lng;
  const stopLat = stop?.lat;
  const stopName = stop?.name;
  const position = ride?.position ?? null;
  const busLng = position?.lng;
  const busLat = position?.lat;
  const observedAt = position?.observedAt;
  const shownRef = useRef<Shown | null>(null);
  // The camera keeps the bus, and the stop when there is one, in view until the person moves the map.
  const followRef = useRef(true);
  const framedRef = useRef(false);
  const cardRef = useRef<HTMLElement>(null);
  const frame = (point: LngLat, animate: boolean) => {
    if (!map) return;
    const padding = cardPadding(cardRef.current);
    const duration = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? MOVE_MS : 0;
    if (stopLng !== undefined && stopLat !== undefined) {
      map.fitBounds(new maplibregl.LngLatBounds(point, point).extend([stopLng, stopLat]),
        { padding, maxZoom: 16, duration });
    } else if (animate) {
      map.easeTo({ center: point, padding, duration });
    } else {
      map.jumpTo({ center: point, zoom: 15, padding });
    }
  };
  const frameRef = useRef(frame);
  useEffect(() => { frameRef.current = frame; });

  useEffect(() => {
    if (!map) return;
    const stopFollowing = () => { followRef.current = false; };
    map.on("dragstart", stopFollowing);
    return () => { map.off("dragstart", stopFollowing); };
  }, [map]);

  // Route, stop and bus layers, drawn again when a theme change replaces the map style.
  useEffect(() => {
    if (!map || line.length < 2) return;
    const draw = () => safelyRunMapOperation("draw-shared-ride", () => {
      upsertGeoJsonSource(map, ROUTE_SOURCE, { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString", coordinates: line }, properties: {} }] });
      upsertGeoJsonSource(map, STOP_SOURCE, { type: "FeatureCollection", features: stopLng !== undefined && stopLat !== undefined
        ? [{ type: "Feature", geometry: { type: "Point", coordinates: [stopLng, stopLat] }, properties: { name: stopName ?? "" } }] : [] });
      upsertGeoJsonSource(map, BUS_SOURCE, busFrame(shownRef.current, color));
      if (!map.getLayer(ROUTE_LAYER)) {
        map.addLayer({ id: ROUTE_LAYER, type: "line", source: ROUTE_SOURCE, layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": color, "line-width": 5, "line-opacity": 0.85 } });
      }
      if (!map.getLayer(STOP_LAYER)) {
        map.addLayer({ id: STOP_LAYER, type: "circle", source: STOP_SOURCE,
          paint: { "circle-radius": 8, "circle-color": "#ffffff", "circle-stroke-width": 4, "circle-stroke-color": color } });
      }
      if (!map.getLayer(STOP_LABEL_LAYER)) {
        map.addLayer({ id: STOP_LABEL_LAYER, type: "symbol", source: STOP_SOURCE,
          layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Medium"], "text-size": 12, "text-offset": [0, 1.4], "text-anchor": "top" },
          paint: { "text-color": "#141414", "text-halo-color": "#F6F2E9", "text-halo-width": 2 } });
      }
      if (!map.getLayer(BUS_LAYER)) {
        map.addLayer({ id: BUS_LAYER, type: "symbol", source: BUS_SOURCE,
          layout: { "icon-image": ["get", "icon"], "icon-rotate": ["to-number", ["get", "heading"], 0], "icon-rotation-alignment": "map",
            "icon-pitch-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true,
            "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 1.15, 17, 1.5] } });
      }
    });
    draw();
    map.on("style.load", draw);
    return () => { map.off("style.load", draw); };
  }, [map, line, color, stopLng, stopLat, stopName]);

  // Each new position: the bus glides there along the route, as on the app's map.
  useEffect(() => {
    if (!map || busLng === undefined || busLat === undefined) return;
    const raw: LngLat = [busLng, busLat];
    const previous = shownRef.current;
    const snapped = snapToRoute(line, raw, { maxMeters: 60, previousAlong: previous?.along });
    const target: Shown = snapped ? { point: snapped.point, heading: snapped.heading, along: snapped.along } : { point: raw, heading: previous?.heading ?? 0 };
    const draw = (shown: Shown) => (map.getSource(BUS_SOURCE) as GeoJSONSource | undefined)?.setData(busFrame(shown, color));
    let animation = 0;
    if (!previous || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      shownRef.current = target;
      draw(target);
    } else {
      const path = pathBetween(line, previous.point, target.point);
      const started = performance.now();
      const step = (time: number) => {
        const k = easeOut((time - started) / MOVE_MS);
        const at = pointAlong(path, k);
        shownRef.current = k >= 1 ? target : { point: at.point, heading: at.heading ?? target.heading, along: previous.along };
        draw(shownRef.current);
        if (k < 1) animation = requestAnimationFrame(step);
      };
      animation = requestAnimationFrame(step);
    }
    if (!framedRef.current) {
      framedRef.current = true;
      frameRef.current(target.point, false);
    } else if (followRef.current) {
      frameRef.current(target.point, true);
    }
    return () => cancelAnimationFrame(animation);
  }, [map, line, color, busLng, busLat, observedAt]);

  const recenter = () => {
    followRef.current = true;
    if (shownRef.current) frame(shownRef.current.point, true);
  };

  let content;
  if (state.kind === "loading") {
    content = (
      <div className="space-y-3" role="status" aria-label="Carregando a viagem">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="skeleton-shimmer h-7 w-16 rounded-full" />
            <div className="skeleton-shimmer h-4 w-28 rounded-lg" />
          </div>
          <div className="skeleton-shimmer h-6 w-20 rounded-full" />
        </div>
        <div className="skeleton-shimmer h-6 w-4/5 rounded-lg" />
        <div className="skeleton-shimmer h-4 w-2/3 rounded-lg" />
        <div className="flex gap-2 pt-1">
          <div className="skeleton-shimmer h-11 flex-1 rounded-xl" />
          <div className="skeleton-shimmer h-11 flex-1 rounded-xl" />
        </div>
        <span className="sr-only">Carregando a viagem…</span>
      </div>
    );
  } else if (state.kind === "failed") {
    content = (
      <>
        <div className="flex items-start justify-between gap-2">
          <h1 className="text-base font-semibold leading-snug">Não foi possível carregar a viagem</h1>
          <span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
            Reconectando
          </span>
        </div>
        <p className="mt-1.5 text-sm text-foreground/75">
          Verificando conexão com o servidor. A página será atualizada automaticamente.
        </p>
        <div className="mt-4 flex">
          <Link href="/" className={PRIMARY}>Abrir Antiwalk</Link>
        </div>
      </>
    );
  } else if (state.kind === "missing" || !ride) {
    content = (
      <>
        <RideStatusPill active={false} label="Link encerrado" />
        <h1 className="mt-2.5 text-base font-semibold leading-snug">Este link não está mais ativo</h1>
        <p className="mt-1 text-sm text-foreground/75">
          A viagem terminou ou o link expirou. Peça um novo a quem compartilhou.
        </p>
        <div className="mt-4 flex">
          <Link href="/" className={PRIMARY}>Abrir Antiwalk</Link>
        </div>
      </>
    );
  } else {
    const note = ridePositionNote(ride, now);
    const remaining = ride.status === "active" ? remainingText(ride.remainingMeters) : null;
    const lastUpdate = note ?? (ride.status === "active" && position
      ? `${positionAgeLabel({ observedAt: position.observedAt } as BusVehicle, now)}.`
      : ride.status !== "active"
        ? "Este link parou de atualizar."
        : null);

    content = (
      <>
        <div className="flex items-center gap-2.5">
          <LineChip line={ride.line} color={ride.color} textColor={ride.textColor} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/75">{ride.routeName}</span>
          <RideStatusPill active={ride.status === "active"} label={ride.status === "active" ? "Ao vivo" : "Encerrada"} />
        </div>
        <h1 className="mt-3 text-lg font-bold leading-snug tracking-[-0.01em]">{rideHeadline(ride, now)}</h1>
        {(remaining || lastUpdate) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-foreground/75">
            {remaining && (
              <span className="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-foreground dark:bg-white/12">
                {`${remaining[0].toUpperCase()}${remaining.slice(1)}`}
              </span>
            )}
            {lastUpdate && <span className="text-xs leading-snug">{lastUpdate}</span>}
          </div>
        )}
        <div className="mt-4 flex flex-col gap-2 min-[360px]:flex-row">
          {ride.status === "active" && position && (
            <button type="button" onClick={recenter} className={SECONDARY}>
              <LocateFixed className="h-4 w-4 shrink-0" aria-hidden />
              Centralizar no ônibus
            </button>
          )}
          <Link href="/" className={PRIMARY}>Abrir Antiwalk</Link>
        </div>
        <p className="mt-3 flex items-start gap-2 text-xs text-foreground/75">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" aria-hidden />
          <span>Ônibus {ride.vehicleId}, seguido pelo GPS da própria linha. A localização de quem compartilhou não é enviada.</span>
        </p>
      </>
    );
  }

  return (
    <main
      className={[
        "relative h-dvh w-full overflow-hidden bg-background",
        "[&_.maplibregl-ctrl-bottom-right]:top-[max(1rem,env(safe-area-inset-top,0px))]!",
        "[&_.maplibregl-ctrl-bottom-right]:bottom-auto!",
        "[&_.maplibregl-ctrl-bottom-left]:top-[max(1rem,env(safe-area-inset-top,0px))]!",
        "[&_.maplibregl-ctrl-bottom-left]:bottom-auto!",
        "[&_.maplibregl-ctrl-bottom-left]:left-[max(12px,env(safe-area-inset-left,0px))]!",
        "[&_.maplibregl-ctrl-bottom-left]:max-w-[calc(100%-5.5rem)]",
        "md:[&_.maplibregl-ctrl-bottom-right]:top-auto!",
        "md:[&_.maplibregl-ctrl-bottom-right]:bottom-[max(20px,env(safe-area-inset-bottom,0px))]!",
        "md:[&_.maplibregl-ctrl-bottom-left]:top-auto!",
        "md:[&_.maplibregl-ctrl-bottom-left]:bottom-[max(12px,env(safe-area-inset-bottom,0px))]!",
        "md:[&_.maplibregl-ctrl-bottom-left]:left-[424px]!",
        "md:[&_.maplibregl-ctrl-bottom-left]:max-w-none",
      ].join(" ")}
    >
      <div className="absolute inset-0 z-0">
        <MapView onMapReady={setMap} />
      </div>
      <section
        ref={cardRef}
        aria-live="polite"
        className="glass-panel-dense fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 right-3 z-10 max-h-[calc(100dvh-max(1rem,env(safe-area-inset-top))-max(1rem,env(safe-area-inset-bottom))-10.5rem)] overflow-y-auto rounded-[1.75rem] p-4 text-foreground md:bottom-auto md:left-4 md:right-auto md:top-4 md:max-h-[calc(100dvh-2rem)] md:w-[392px]"
      >
        {content}
      </section>
    </main>
  );
}
