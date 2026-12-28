"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import Link from "next/link";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import { Bell, BellRing, LocateFixed, RefreshCw, ShieldCheck, X } from "lucide-react";
import { useAlightAlert } from "@/lib/hooks/useAlightAlert";
import { busIconId } from "@/lib/map/bus-icon";
import { safelyRunMapOperation, upsertGeoJsonSource } from "@/lib/map/features";
import {
  easeOut,
  pathBetween,
  pointAlongPrepared,
  preparePath,
  snapToRoute,
  type LngLat,
  type PathSnap,
} from "@/lib/map/vehicle-motion";
import { retryNow } from "@/lib/transport/connection";
import { positionAgeLabel } from "@/lib/transport/quality";
import {
  RIDE_TOKEN_PATTERN,
  remainingText,
  rideHeadline,
  ridePositionNote,
} from "@/lib/transport/rides";
import type { BusVehicle } from "@/lib/transport/types";
import { useRide } from "@/lib/transport/use-ride";
import { useVisibleClock } from "@/lib/transport/visibility";
import LineChip from "./LineChip";
import MapView from "./Map";
import { useTheme } from "./ThemeProvider";
import VehicleCrowding from "./VehicleCrowding";
import RideStatusPill, {
  RIDE_PRIMARY_BUTTON,
  RIDE_SECONDARY_BUTTON,
} from "./ride/RideStatusPill";

const ROUTE_SOURCE = "ride-route-source";
const STOP_SOURCE = "ride-stop-source";
const BUS_SOURCE = "ride-bus-source";
const ROUTE_LAYER = "ride-route-layer";
const STOP_LAYER = "ride-stop-layer";
const STOP_LABEL_LAYER = "ride-stop-label-layer";
const BUS_LAYER = "ride-bus-layer";
const MOVE_MS = 1200;

interface Shown {
  point: LngLat;
  heading: number;
  along?: number;
  snap?: PathSnap | null;
}

interface MapCtrlVars {
  left: string;
  bottom: string;
}

const INITIAL_CTRL_VARS: MapCtrlVars = {
  left: "max(12px, env(safe-area-inset-left, 0px))",
  bottom: "calc(16rem + env(safe-area-inset-bottom, 0px))",
};

function busFrame(shown: Shown | null, color: string): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: shown
      ? [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: shown.point },
            properties: {
              heading: shown.heading,
              icon: busIconId(color),
            },
          },
        ]
      : [],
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
  const bottom = Math.min(
    (box ? vh - box.top : 260) + 32,
    Math.max(60, vh - 180),
  );
  return { top: 68, bottom, left: 40, right: 72 };
}

function computeMapCtrlVars(card: HTMLElement | null): MapCtrlVars {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const box = card?.getBoundingClientRect();
  if (vw >= 768) {
    const leftPx = Math.round((box?.right ?? 408) + 16);
    return {
      left: `${leftPx}px`,
      bottom: "max(16px, env(safe-area-inset-bottom, 0px))",
    };
  }
  const bottomPx = box
    ? Math.max(24, Math.min(Math.round(vh - box.top + 16), Math.max(24, vh - 120)))
    : 240;
  return {
    left: "max(12px, env(safe-area-inset-left, 0px))",
    bottom: `${bottomPx}px`,
  };
}

/** The page a shared ride's link opens: the bus on its route, live, and when it reaches the stop. */
export default function RideView({ token }: { token: string }) {
  const { resolvedTheme } = useTheme();
  const valid = RIDE_TOKEN_PATTERN.test(token);
  const [retrying, setRetrying] = useState(false);
  const retryFrameRef = useRef<number | null>(null);
  const live = useRide(valid && !retrying ? token : null);
  const state = valid ? live : { kind: "missing" as const };
  const now = useVisibleClock(5000);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [ctrlVars, setCtrlVars] = useState<MapCtrlVars>(INITIAL_CTRL_VARS);
  const [alightAlertEnabled, setAlightAlertEnabled] = useState(false);

  const ride = state.kind === "ready" ? state.ride : null;
  const trip = state.kind === "ready" ? state.trip : null;
  const alight = useAlightAlert(
    ride,
    alightAlertEnabled && ride?.status === "active",
    trip,
    token,
  );
  const line = useMemo(
    () => trip?.coordinates.map(([lat, lng]) => [lng, lat] as LngLat) ?? [],
    [trip],
  );
  const color = ride?.color ?? "#F5A300";
  const isActive = ride?.status === "active";
  const stop = ride?.alightStop ?? null;
  const stopLng = stop?.lng;
  const stopLat = stop?.lat;
  const stopName = stop?.name;
  const position = ride?.position ?? null;
  const busLng = position?.lng;
  const busLat = position?.lat;

  const shownRef = useRef<Shown | null>(null);
  const lastCoordsRef = useRef<{ lat: number; lng: number; hasLine: boolean } | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  // The camera keeps the bus, and the stop when there is one, in view until the person moves or zooms the map.
  const followRef = useRef(true);
  const framedRef = useRef(false);
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mapRef.current = map;
  }, [map]);

  useEffect(() => {
    return () => {
      if (retryFrameRef.current !== null) {
        window.cancelAnimationFrame(retryFrameRef.current);
      }
    };
  }, []);

  const frame = useCallback(
    (point: LngLat, animate: boolean) => {
      if (!map) return;
      const padding = cardPadding(cardRef.current);
      const duration =
        animate &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? MOVE_MS
          : 0;
      if (stopLng !== undefined && stopLat !== undefined) {
        map.fitBounds(
          new maplibregl.LngLatBounds(point, point).extend([stopLng, stopLat]),
          { padding, maxZoom: 16, duration },
        );
      } else if (animate) {
        map.easeTo({ center: point, padding, duration });
      } else {
        map.jumpTo({ center: point, zoom: 15, padding });
      }
    },
    [map, stopLng, stopLat],
  );

  const frameRef = useRef(frame);
  useEffect(() => {
    frameRef.current = frame;
  }, [frame]);

  // Reset camera and vehicle animation state whenever the ride token changes.
  useEffect(() => {
    shownRef.current = null;
    lastCoordsRef.current = null;
    followRef.current = true;
    framedRef.current = false;
    const currentMap = mapRef.current;
    if (currentMap) {
      safelyRunMapOperation("reset-shared-ride", () => {
        (currentMap.getSource(BUS_SOURCE) as GeoJSONSource | undefined)?.setData(
          busFrame(null, "#F5A300"),
        );
      });
    }
  }, [token]);

  // Pause camera follow on user drag OR manual zoom (originalEvent distinguishes user input from fitBounds/easeTo).
  useEffect(() => {
    if (!map) return;
    const stopFollowing = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) {
        followRef.current = false;
      }
    };
    map.on("dragstart", stopFollowing);
    map.on("zoomstart", stopFollowing);
    return () => {
      map.off("dragstart", stopFollowing);
      map.off("zoomstart", stopFollowing);
    };
  }, [map]);

  // Sync map control insets and camera padding on window resize or card height changes.
  useEffect(() => {
    let pendingFrame = 0;

    const updateLayout = (shouldReframe: boolean) => {
      setCtrlVars((previous) => {
        const next = computeMapCtrlVars(cardRef.current);
        return previous.left === next.left && previous.bottom === next.bottom
          ? previous
          : next;
      });
      if (shouldReframe && followRef.current && shownRef.current) {
        frameRef.current(shownRef.current.point, false);
      }
    };

    const scheduleUpdate = (shouldReframe: boolean) => {
      window.cancelAnimationFrame(pendingFrame);
      pendingFrame = window.requestAnimationFrame(() =>
        updateLayout(shouldReframe),
      );
    };

    const onResize = () => scheduleUpdate(true);
    window.addEventListener("resize", onResize);

    const card = cardRef.current;
    let observer: ResizeObserver | null = null;
    if (card && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => scheduleUpdate(false));
      observer.observe(card);
    }

    scheduleUpdate(false);

    return () => {
      window.cancelAnimationFrame(pendingFrame);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, []);

  // Route, stop, and bus layers — always created even when line.length < 2 so the bus never disappears.
  useEffect(() => {
    if (!map) return;
    const labelTextColor = resolvedTheme === "dark" ? "#EFE9DC" : "#141414";
    const labelHaloColor = resolvedTheme === "dark" ? "#131210" : "#F6F2E9";

    const draw = () =>
      safelyRunMapOperation("draw-shared-ride", () => {
        upsertGeoJsonSource(map, ROUTE_SOURCE, {
          type: "FeatureCollection",
          features:
            line.length >= 2
              ? [
                  {
                    type: "Feature",
                    geometry: { type: "LineString", coordinates: line },
                    properties: {},
                  },
                ]
              : [],
        });

        upsertGeoJsonSource(map, STOP_SOURCE, {
          type: "FeatureCollection",
          features:
            stopLng !== undefined && stopLat !== undefined
              ? [
                  {
                    type: "Feature",
                    geometry: { type: "Point", coordinates: [stopLng, stopLat] },
                    properties: { name: stopName ?? "" },
                  },
                ]
              : [],
        });

        upsertGeoJsonSource(map, BUS_SOURCE, busFrame(shownRef.current, color));

        if (!map.getLayer(ROUTE_LAYER)) {
          map.addLayer({
            id: ROUTE_LAYER,
            type: "line",
            source: ROUTE_SOURCE,
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": color,
              "line-width": 5,
              "line-opacity": 0.85,
            },
          });
        } else {
          map.setPaintProperty(ROUTE_LAYER, "line-color", color);
        }

        if (!map.getLayer(STOP_LAYER)) {
          map.addLayer({
            id: STOP_LAYER,
            type: "circle",
            source: STOP_SOURCE,
            paint: {
              "circle-radius": 8,
              "circle-color": "#ffffff",
              "circle-stroke-width": 4,
              "circle-stroke-color": color,
            },
          });
        } else {
          map.setPaintProperty(STOP_LAYER, "circle-stroke-color", color);
        }

        if (!map.getLayer(STOP_LABEL_LAYER)) {
          map.addLayer({
            id: STOP_LABEL_LAYER,
            type: "symbol",
            source: STOP_SOURCE,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Medium"],
              "text-size": 12,
              "text-offset": [0, 1.4],
              "text-anchor": "top",
            },
            paint: {
              "text-color": labelTextColor,
              "text-halo-color": labelHaloColor,
              "text-halo-width": 2,
            },
          });
        } else {
          map.setPaintProperty(STOP_LABEL_LAYER, "text-color", labelTextColor);
          map.setPaintProperty(
            STOP_LABEL_LAYER,
            "text-halo-color",
            labelHaloColor,
          );
        }

        if (!map.getLayer(BUS_LAYER)) {
          map.addLayer({
            id: BUS_LAYER,
            type: "symbol",
            source: BUS_SOURCE,
            layout: {
              "icon-image": ["get", "icon"],
              "icon-rotate": ["to-number", ["get", "heading"], 0],
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10,
                1,
                14,
                1.15,
                17,
                1.5,
              ],
            },
          });
        }
      });

    draw();
    map.on("style.load", draw);
    return () => {
      map.off("style.load", draw);
    };
  }, [map, line, color, stopLng, stopLat, stopName, resolvedTheme]);

  // Animate along prepared route path ONLY when coordinates actually change; clear marker when inactive/missing.
  useEffect(() => {
    if (!map) return;

    const drawBus = (shown: Shown | null) =>
      safelyRunMapOperation("update-shared-ride-bus", () => {
        (map.getSource(BUS_SOURCE) as GeoJSONSource | undefined)?.setData(
          busFrame(shown, color),
        );
      });

    if (
      !isActive ||
      busLng === undefined ||
      busLat === undefined ||
      !Number.isFinite(busLng) ||
      !Number.isFinite(busLat)
    ) {
      shownRef.current = null;
      lastCoordsRef.current = null;
      drawBus(null);
      return;
    }

    const hasLine = line.length >= 2;
    const previousCoords = lastCoordsRef.current;
    const coordsUnchanged =
      previousCoords !== null &&
      previousCoords.lat === busLat &&
      previousCoords.lng === busLng &&
      previousCoords.hasLine === hasLine &&
      shownRef.current !== null;

    if (coordsUnchanged) {
      // Only refresh icon color without re-animating or re-framing a stationary bus.
      drawBus(shownRef.current);
      return;
    }

    lastCoordsRef.current = { lat: busLat, lng: busLng, hasLine };

    const raw: LngLat = [busLng, busLat];
    const previous = shownRef.current;
    const snapped = snapToRoute(line, raw, {
      maxMeters: 60,
      previousAlong: previous?.along,
    });
    const target: Shown = snapped
      ? {
          point: snapped.point,
          heading: snapped.heading,
          along: snapped.along,
          snap: snapped,
        }
      : { point: raw, heading: previous?.heading ?? 0, snap: null };

    let animation = 0;
    if (
      !previous ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      shownRef.current = target;
      drawBus(target);
    } else {
      const path = pathBetween(line, previous.point, target.point, {
        fromSnap: previous.snap ?? null,
        toSnap: target.snap ?? null,
      });
      const prepared = preparePath(path);
      const started = performance.now();
      const step = (time: number) => {
        const k = easeOut((time - started) / MOVE_MS);
        const at = pointAlongPrepared(prepared, k);
        shownRef.current =
          k >= 1
            ? target
            : {
                point: at.point,
                heading: at.heading ?? target.heading,
                along: previous.along,
                snap: previous.snap,
              };
        drawBus(shownRef.current);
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
  }, [map, line, color, busLng, busLat, isActive]);

  const recenter = () => {
    followRef.current = true;
    if (shownRef.current) frame(shownRef.current.point, true);
  };

  const handleManualRetry = () => {
    retryNow();
    setRetrying(true);
    if (retryFrameRef.current !== null) {
      window.cancelAnimationFrame(retryFrameRef.current);
    }
    retryFrameRef.current = window.requestAnimationFrame(() => {
      retryFrameRef.current = null;
      setRetrying(false);
    });
  };

  const statusAnnouncement =
    state.kind === "failed"
      ? "Não foi possível carregar a viagem. Tentando reconectar."
      : state.kind === "missing"
        ? "Este link de viagem não está mais ativo."
        : ride?.status === "ended"
          ? "A viagem compartilhada foi encerrada."
          : state.kind === "ready"
            ? `Acompanhando ônibus da linha ${ride?.line ?? ""}.`
            : "";

  let content;
  if (state.kind === "loading") {
    content = (
      <div className="space-y-3" role="status" aria-label="Carregando a viagem">
        <h1 className="sr-only">Carregando viagem compartilhada</h1>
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
          <h1 className="text-base font-semibold leading-snug">
            Não foi possível carregar a viagem
          </h1>
          <span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
            Reconectando
          </span>
        </div>
        <p className="mt-1.5 text-sm text-foreground/75">
          Verificando conexão com o servidor. A página será atualizada
          automaticamente ou você pode tentar agora.
        </p>
        <div className="mt-4 flex flex-col gap-2 min-[360px]:flex-row">
          <button
            type="button"
            onClick={handleManualRetry}
            className={`${RIDE_SECONDARY_BUTTON} flex-1`}
          >
            <RefreshCw className="h-4 w-4 shrink-0" aria-hidden />
            Tentar novamente
          </button>
          <Link href="/" className={RIDE_PRIMARY_BUTTON}>
            Abrir Antiwalk
          </Link>
        </div>
      </>
    );
  } else if (state.kind === "missing" || !ride) {
    content = (
      <>
        <RideStatusPill active={false} label="Link encerrado" size="md" />
        <h1 className="mt-2.5 text-base font-semibold leading-snug">
          Este link não está mais ativo
        </h1>
        <p className="mt-1 text-sm text-foreground/75">
          A viagem terminou ou o link expirou. Peça um novo a quem compartilhou.
        </p>
        <div className="mt-4 flex">
          <Link href="/" className={RIDE_PRIMARY_BUTTON}>
            Abrir Antiwalk
          </Link>
        </div>
      </>
    );
  } else {
    const note = ridePositionNote(ride, now);
    const remaining =
      ride.status === "active" ? remainingText(ride.remainingMeters) : null;
    const stopsRemainingLabel =
      ride.status === "active" &&
      ride.alightStop &&
      alight.stopsRemaining !== null &&
      alight.stopsRemaining > 0
        ? alight.stopsRemaining === 1
          ? "Falta 1 parada"
          : `Faltam ${alight.stopsRemaining} paradas`
        : null;
    const lastUpdate =
      note ??
      (ride.status === "active" && position
        ? `${positionAgeLabel({ observedAt: position.observedAt } as BusVehicle, now)}.`
        : ride.status !== "active"
          ? "Este link parou de atualizar."
          : null);

    const toggleAlightAlert = () => {
      const next = !alightAlertEnabled;
      setAlightAlertEnabled(next);
      if (next && alight.permission === "default") {
        void alight.requestPermission();
      }
    };

    content = (
      <>
        <div className="flex items-center gap-2.5">
          <LineChip
            line={ride.line}
            color={ride.color}
            textColor={ride.textColor}
          />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/75">
            {ride.routeName}
          </span>
          <RideStatusPill
            active={ride.status === "active"}
            label={ride.status === "active" ? "Ao vivo" : "Encerrada"}
            size="md"
          />
        </div>
        <h1 className="mt-3 text-lg font-bold leading-snug tracking-[-0.01em]">
          {rideHeadline(ride, now)}
        </h1>
        {(remaining || stopsRemainingLabel || lastUpdate) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-foreground/75">
            {remaining && (
              <span className="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-foreground dark:bg-white/12">
                {`${remaining[0].toUpperCase()}${remaining.slice(1)}`}
              </span>
            )}
            {stopsRemainingLabel && (
              <span className="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-foreground dark:bg-white/12">
                {stopsRemainingLabel}
              </span>
            )}
            {lastUpdate && (
              <span className="text-xs leading-snug">{lastUpdate}</span>
            )}
          </div>
        )}
        {ride.status === "active" && (
          <VehicleCrowding
            vehicleId={ride.vehicleId}
            streamCrowding={ride.crowding}
            fetchFromApi={ride.crowding === undefined}
            allowReport={false}
            now={now}
            variant="card"
          />
        )}
        {ride.status === "active" &&
          ride.alightStop &&
          alightAlertEnabled &&
          alight.alertMessage && (
            <div
              role="alert"
              className={`mt-3 flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold leading-snug ${
                alight.alertStage === "arrived"
                  ? "border-emerald-700/35 bg-emerald-500/18 text-emerald-950 dark:border-emerald-300/35 dark:bg-emerald-400/18 dark:text-emerald-100"
                  : alight.alertStage === "next"
                    ? "border-amber-700/45 bg-cta/30 text-foreground dark:border-cta/50 dark:bg-cta/25"
                    : "border-amber-700/30 bg-amber-500/15 text-amber-950 dark:border-amber-300/30 dark:bg-amber-400/15 dark:text-amber-100"
              }`}
            >
              <BellRing className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{alight.alertMessage}</span>
              <button
                type="button"
                onClick={alight.dismissAlert}
                aria-label="Dispensar aviso de desembarque"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          )}
        {ride.status === "active" && ride.alightStop && (
          <div className="mt-3">
            <button
              type="button"
              aria-pressed={alightAlertEnabled}
              onClick={toggleAlightAlert}
              className={`glass-interactive flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                alightAlertEnabled
                  ? "border-cta/50 bg-cta/20 text-foreground"
                  : "border-foreground/15 bg-background/50 text-foreground hover:bg-background/75"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                {alightAlertEnabled ? (
                  <BellRing className="h-4 w-4 shrink-0" aria-hidden />
                ) : (
                  <Bell className="h-4 w-4 shrink-0" aria-hidden />
                )}
                <span>Avisar ao desembarcar</span>
              </span>
              <span className="text-[11px] font-medium text-foreground/75">
                {alightAlertEnabled
                  ? alight.wakeLockActive
                    ? "Ativo · tela acesa"
                    : "Ativo"
                  : "Desativado"}
              </span>
            </button>
          </div>
        )}
        <div className="mt-4 flex flex-col gap-2 min-[360px]:flex-row">
          {ride.status === "active" && position && (
            <button
              type="button"
              onClick={recenter}
              className={`${RIDE_SECONDARY_BUTTON} flex-1`}
            >
              <LocateFixed className="h-4 w-4 shrink-0" aria-hidden />
              Centralizar no ônibus
            </button>
          )}
          <Link href="/" className={RIDE_PRIMARY_BUTTON}>
            Abrir Antiwalk
          </Link>
        </div>
        <p className="mt-3 flex items-start gap-2 text-xs text-foreground/75">
          <ShieldCheck
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground"
            aria-hidden
          />
          <span>
            Ônibus {ride.vehicleId}, seguido pelo GPS da própria linha. A
            localização de quem compartilhou não é enviada.
          </span>
        </p>
      </>
    );
  }

  const mapControlStyle = {
    "--map-ctrl-left": ctrlVars.left,
    "--map-ctrl-bottom": ctrlVars.bottom,
  } as CSSProperties;

  return (
    <main
      style={mapControlStyle}
      className="relative h-dvh w-full overflow-hidden bg-background"
    >
      <div className="absolute inset-0 z-0">
        <MapView onMapReady={setMap} />
      </div>
      <section
        ref={cardRef}
        className="glass-panel-dense fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 right-3 z-10 max-h-[calc(100dvh-max(1rem,env(safe-area-inset-top))-max(1rem,env(safe-area-inset-bottom))-10.5rem)] overflow-y-auto rounded-[1.75rem] p-4 text-foreground md:bottom-auto md:left-4 md:right-auto md:top-4 md:max-h-[calc(100dvh-2rem)] md:w-[392px]"
      >
        <span className="sr-only" role="status" aria-live="polite">
          {statusAnnouncement}
        </span>
        {content}
      </section>
    </main>
  );
}
