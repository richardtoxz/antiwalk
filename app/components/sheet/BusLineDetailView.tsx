"use client";

import { Fragment, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AlertCircle, AlertTriangle, Bus, Check, ChevronDown, Clock, LayoutList, LocateFixed, Share2, Star } from "lucide-react";
import type { LngLat } from "@/lib/geo/route-geometry";
import { useGeolocation } from "@/lib/hooks/useGeolocation";
import {
  readFavoriteStops,
  readFavoriteStopsOnServer,
  subscribeFavoriteStops,
  toggleFavoriteStop,
  type FavoriteStop,
} from "@/lib/navigation/favorite-stops";
import { lineSelection, type ToggleFavoriteResult } from "@/lib/navigation/favorites";
import { busLineAlerts } from "@/lib/transport/alerts";
import { walkingLabel } from "@/lib/transport/nearby";
import { positionQuality } from "@/lib/transport/quality";
import type { BusDataStatus } from "@/lib/transport/realtime";
import {
  analyzeLineHeadway,
  nearestStop,
  projectVehiclesOntoStops,
  stopsAwayFrom,
  type ProjectedVehicle,
} from "@/lib/transport/stop-board";
import type { BusRouteDetailsResponse, BusVehicle, SearchSelection } from "@/lib/transport/types";
import { crowdingLabel } from "@/lib/transport/crowding";
import { useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import ArrivalPanel from "../ArrivalPanel";
import { contrastingTextColor } from "../LineChip";
import { ServiceAlertsSection } from "../ServiceAlerts";
import LineTimetable from "./LineTimetable";
import RouteReliabilityLine from "./RouteReliabilityLine";
import { WheelchairBadge } from "./WheelchairBadge";
import { useTransientStatus } from "./useTransientStatus";

const HEX_COLOR_RE = /^#?([0-9a-f]{6})$/i;

function formatTimeAgo(timestamp: string | null, now: number): string {
  if (!timestamp) return "Sem atualização ainda";

  const deltaMs = now - new Date(timestamp).getTime();
  if (!Number.isFinite(deltaMs) || deltaMs < 0) return "Atualizado agora";

  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 60) return `Atualizado há ${seconds} s`;

  const minutes = Math.floor(seconds / 60);
  return `Atualizado há ${minutes} min`;
}

const DATA_LABELS: Record<string, string> = {
  fresh: "Posições ao vivo",
  mixed: "Parte das posições está desatualizada",
  stale: "Posições sem atualização recente",
  expired: "Posições expiradas — aguardando sinal",
  unknown: "Horário das posições não confirmado",
  waiting: "Aguardando sinal ao vivo",
  unavailable: "Dados ao vivo indisponíveis agora",
};

function formatDistanceCompact(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 120) return "Chegando à próx.";
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1).replace(".", ",")} km da próx.`;
  }
  return `${Math.max(50, Math.round(meters / 10) * 10)} m da próx.`;
}

function BusLoadingSkeleton() {
  return (
    <div className="mt-4 space-y-3" role="status">
      <div className="glass-card rounded-[1.25rem] p-3">
        <div className="skeleton-shimmer h-3 w-24 rounded-md" aria-hidden />
        <div className="skeleton-shimmer mt-2 h-4 w-48 rounded-md" aria-hidden />
      </div>
      <div className="space-y-2 pt-1">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex min-h-12 items-center gap-3 px-1">
            <div className="skeleton-shimmer h-3 w-3 shrink-0 rounded-full" aria-hidden />
            <div className="skeleton-shimmer h-4 flex-1 rounded-md" aria-hidden />
          </div>
        ))}
      </div>
      <span className="sr-only">Carregando paradas e posições…</span>
    </div>
  );
}

export interface BusLineDetailViewProps {
  focusedLine: string;
  currentDirectionId: number;
  currentRouteData?: BusRouteDetailsResponse;
  focusedBusVehicles: BusVehicle[];
  busesOtherWay: number;
  onShowVehicle: (vehicleId: string) => void;
  busStatus?: BusDataStatus;
  busDataQuality?: string;
  busLastUpdate: string | null;
  isBusLoading: boolean;
  busError: string | null;
  onRetryBus: () => void;
  selectedStopId: number | null;
  onSelectStop: (id: number | null) => void;
  onChangeLineDirection: (line: string, directionId: number) => void;
  isRealtimeFallback: boolean;
  hasCachedRoutes: boolean;
  disconnected: boolean;
  isFavorite: boolean;
  onToggleFavorite?: (item: SearchSelection) => ToggleFavoriteResult | void;
  onShare?: () => Promise<"shared" | "copied" | "failed">;
  routeLine?: LngLat[];
  onOpenStopBoard?: (stop: FavoriteStop) => void;
  now?: number;
}

export default function BusLineDetailView({
  focusedLine,
  currentDirectionId,
  currentRouteData,
  focusedBusVehicles,
  busesOtherWay,
  onShowVehicle,
  busStatus,
  busDataQuality: busDataQualityProp,
  busLastUpdate,
  isBusLoading,
  busError,
  onRetryBus,
  selectedStopId,
  onSelectStop,
  onChangeLineDirection,
  isRealtimeFallback,
  hasCachedRoutes,
  disconnected,
  isFavorite,
  onToggleFavorite,
  onShare,
  routeLine,
  onOpenStopBoard,
  now: nowProp,
}: BusLineDetailViewProps) {
  const clockNow = useVisibleClock();
  const now = nowProp ?? clockNow;
  const favoriteStops = useSyncExternalStore(
    subscribeFavoriteStops,
    readFavoriteStops,
    readFavoriteStopsOnServer,
  );
  const { message: actionStatus, announce: announceStatus } = useTransientStatus();
  const [expandedStopsKey, setExpandedStopsKey] = useState<string | null>(null);
  const [tappedStopIndex, setTappedStopIndex] = useState<number | null>(null);

  const stopListKey = `${focusedLine}:${currentDirectionId}`;
  const showAllStops = expandedStopsKey === stopListKey;
  const setShowAllStops = (open: boolean) => setExpandedStopsKey(open ? stopListKey : null);

  // Scroll the selected stop into view while respecting prefers-reduced-motion.
  useEffect(() => {
    if (selectedStopId == null) return;
    const frame = requestAnimationFrame(() => {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.querySelector('[data-stop-id] > [aria-expanded="true"]')?.parentElement?.scrollIntoView({
        block: "nearest",
        behavior: reduced ? "auto" : "smooth",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedStopId, tappedStopIndex]);

  const currentDirection = currentRouteData?.directions.find((d) => d.directionId === currentDirectionId);
  const routeStops = useMemo(
    () => currentDirection?.tripDetails?.stops ?? [],
    [currentDirection],
  );
  const effectiveRouteLine = useMemo<LngLat[]>(() => {
    if (routeLine && routeLine.length >= 2) return routeLine;
    const coords = currentDirection?.tripDetails?.coordinates;
    if (!coords || coords.length < 2) return [];
    return coords.map(([lat, lng]) => [lng, lat] as LngLat);
  }, [routeLine, currentDirection]);

  const rawRouteColor = currentRouteData?.route.color;
  const hasRouteColor = Boolean(rawRouteColor && HEX_COLOR_RE.test(rawRouteColor));
  const lineAccentColor = hasRouteColor ? rawRouteColor! : "var(--muted)";
  const lineBadgeBg = hasRouteColor ? rawRouteColor! : "var(--cta)";
  const lineBadgeFg = hasRouteColor ? contrastingTextColor(rawRouteColor!) : "var(--cta-foreground)";

  const projectedVehicles = useMemo(
    () =>
      disconnected
        ? []
        : projectVehiclesOntoStops(focusedBusVehicles, routeStops, effectiveRouteLine, now),
    [disconnected, focusedBusVehicles, routeStops, effectiveRouteLine, now],
  );

  const vehiclesByAfterStop = useMemo(() => {
    const grouped = new Map<number, ProjectedVehicle[]>();
    for (const vehicle of projectedVehicles) {
      const bucket = grouped.get(vehicle.afterStopIndex);
      if (bucket) {
        bucket.push(vehicle);
      } else {
        grouped.set(vehicle.afterStopIndex, [vehicle]);
      }
    }
    return grouped;
  }, [projectedVehicles]);

  const headway = useMemo(() => analyzeLineHeadway(projectedVehicles), [projectedVehicles]);

  // Many lines pass the same stop twice: open only one of its rows, the one that was tapped.
  const selectedStopIndex =
    selectedStopId === null
      ? -1
      : tappedStopIndex !== null && routeStops[tappedStopIndex]?.stopId === selectedStopId
        ? tappedStopIndex
        : routeStops.findIndex((s) => s.stopId === selectedStopId);

  // shortcut: located once, when the line opens. Follow the position if people keep this screen open while walking.
  const { position } = useGeolocation({ autoLocateWhenGranted: true });
  const nearest = useMemo(() => (position ? nearestStop(routeStops, position) : null), [routeStops, position]);

  // At the terminal of a circular line the API also lists the buses that end there.
  const isLoopTerminal =
    (selectedStopIndex === 0 || selectedStopIndex === routeStops.length - 1) &&
    routeStops[0]?.stopId === routeStops.at(-1)?.stopId;

  const freshCount = focusedBusVehicles.filter((v) => positionQuality(v, now) === "fresh").length;
  const computedQuality = (() => {
    if (busStatus === "unavailable") return "unavailable";
    if (!busStatus || busStatus === "waiting") {
      if (busDataQualityProp) return busDataQualityProp;
      return "waiting";
    }
    if (focusedBusVehicles.length === 0) return "empty";
    const qualities = focusedBusVehicles.map((v) => positionQuality(v, now));
    if (qualities.includes("fresh")) return qualities.every((q) => q === "fresh") ? "fresh" : "mixed";
    if (qualities.includes("stale")) return "stale";
    if (qualities.includes("unknown")) return "unknown";
    return "expired";
  })();

  const directionCount = currentRouteData?.directions.length ?? 0;
  const emptyLabel =
    directionCount === 0
      ? "Esta linha está sem viagens no momento"
      : busesOtherWay > 0
        ? `Nenhum ônibus neste sentido agora, ${busesOtherWay} no outro`
        : `Nenhum ônibus no mapa ${directionCount > 1 ? "para este sentido " : ""}agora`;

  const hasHiddenStops =
    !showAllStops &&
    routeStops.some((_, index) => index > 0 && index < routeStops.length - 1 && index !== selectedStopIndex);

  const openStop = (index: number) => {
    setTappedStopIndex(index);
    onSelectStop(routeStops[index].stopId);
  };

  const handleToggleFavorite = () => {
    if (!onToggleFavorite) return;
    const item = lineSelection(focusedLine, currentRouteData?.route.longName);
    const result = onToggleFavorite(item);
    if (result && typeof result === "object") {
      if (!result.persisted) {
        announceStatus(
          result.saved
            ? "Salvo apenas nesta sessão (armazenamento indisponível)"
            : "Removido apenas nesta sessão",
        );
      } else if (result.saved && result.evicted) {
        announceStatus(`Salvo nos favoritos (${result.evicted.title} saiu da lista)`);
      } else {
        announceStatus(result.saved ? "Salvo nos favoritos" : "Removido dos favoritos");
      }
      return;
    }
    announceStatus(isFavorite ? "Removido dos favoritos" : "Salvo nos favoritos");
  };

  const handleShare = async () => {
    if (!onShare) return;
    const result = await onShare();
    if (result === "copied") announceStatus("Link copiado!");
    else if (result === "failed") announceStatus("Não foi possível copiar o link");
  };

  const handleToggleFavoriteStop = (stop: { stopId: number; name: string; lat: number; lng: number }) => {
    const result = toggleFavoriteStop({
      stopId: stop.stopId,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
      lines: [focusedLine],
    });
    if (!result.persisted) {
      announceStatus(
        result.saved
          ? "Ponto salvo apenas nesta sessão (armazenamento indisponível)"
          : "Ponto removido apenas nesta sessão",
      );
      return;
    }
    if (result.saved && result.evicted) {
      announceStatus(`Ponto salvo (${result.evicted.name} saiu de Meus Pontos)`);
      return;
    }
    announceStatus(result.saved ? "Salvo em Meus Pontos" : "Removido de Meus Pontos");
  };

  const renderVehicleMarker = (vehicle: ProjectedVehicle, index: number) => {
    const nextStop = vehicle.nextStopIndex === null ? null : routeStops[vehicle.nextStopIndex];
    const away =
      selectedStopId !== null && selectedStopIndex >= 0 ? stopsAwayFrom(vehicle, routeStops, selectedStopId) : undefined;
    const isFresh = vehicle.quality === "fresh";
    const crowding = crowdingLabel(vehicle.crowding, now);
    const statusBadge =
      away === 0 ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-cta px-2 py-0.5 text-[11px] font-bold text-cta-foreground">
          {isFresh && (
            <span className="relative flex h-1.5 w-1.5" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta-foreground opacity-65 motion-reduce:hidden" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-cta-foreground" />
            </span>
          )}
          <span>Chegando</span>
        </span>
      ) : typeof away === "number" && away > 0 ? (
        <span className="inline-flex items-center rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-foreground dark:bg-white/[0.12]">
          {away === 1 ? "1 parada antes" : `${away} paradas antes`}
        </span>
      ) : away === null ? (
        <span className="text-[11px] font-medium text-foreground/65">Já passou</span>
      ) : vehicle.nextStopIndex !== null ? (
        <span className="text-[11px] font-medium tabular-nums text-foreground/75">
          {formatDistanceCompact(vehicle.distanceToNextStopMeters)}
        </span>
      ) : (
        <span className="text-[11px] font-medium text-foreground/65">Fim do trajeto</span>
      );

    return (
      <li key={`bus:${vehicle.vehicleId}:${vehicle.afterStopIndex}:${index}`} className="relative py-1.5 pl-6">
        <span
          className="absolute left-[-4px] top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full shadow-xs ring-2 ring-card"
          style={{ backgroundColor: lineBadgeBg, color: lineBadgeFg }}
          aria-hidden
        >
          <Bus className="h-3 w-3" aria-hidden />
        </span>
        <button
          type="button"
          onClick={() => onShowVehicle(vehicle.vehicleId)}
          className="glass-interactive flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-border/60 bg-foreground/[0.05] px-2.5 py-1.5 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.07]"
        >
          <span className="font-semibold tabular-nums text-foreground">Ônibus {vehicle.vehicleId}</span>
          {statusBadge}
          {vehicle.delayMinutes !== null && vehicle.delayMinutes >= 3 && (
            <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-950 dark:text-amber-200">
              +{vehicle.delayMinutes} min atraso
            </span>
          )}
          <WheelchairBadge accessible={vehicle.wheelchairAccessible} />
          {crowding && (
            <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-medium text-foreground/85 dark:bg-white/12">
              {crowding}
            </span>
          )}
          {!showAllStops && nextStop && <span className="w-full truncate text-foreground/75">Próxima parada: {nextStop.name}</span>}
        </button>
      </li>
    );
  };

  return (
    <div>
      <div className="flex flex-wrap items-start gap-3">
        <span
          className={cn(
            "shrink-0 rounded-xl px-3 py-1.5 text-base font-bold tabular-nums shadow-sm",
            !hasRouteColor && "bg-muted text-foreground",
          )}
          style={hasRouteColor ? { backgroundColor: rawRouteColor!, color: contrastingTextColor(rawRouteColor!) } : undefined}
        >
          {focusedLine}
        </span>
        <div className="min-w-0 flex-[1_1_5rem]">
          <h2
            className="line-clamp-2 text-base font-semibold leading-snug text-foreground"
            title={currentRouteData?.route.longName}
          >
            {currentRouteData?.route.longName ??
              (busError || disconnected ? "Itinerário indisponível no momento" : "Carregando itinerário…")}
          </h2>
          {currentRouteData?.route.price ? (
            <p className="mt-0.5 text-xs font-medium text-foreground/75 tabular-nums">
              Tarifa R$ {currentRouteData.route.price.toFixed(2).replace(".", ",")}
            </p>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {onToggleFavorite && (
            <button
              type="button"
              onClick={handleToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? "Remover dos favoritos" : "Salvar nos favoritos"}
              className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Star
                className={cn("h-5 w-5", isFavorite && "fill-current text-amber-700 dark:text-cta")}
                aria-hidden
              />
            </button>
          )}
          {onShare && (
            <button
              type="button"
              onClick={handleShare}
              aria-label="Compartilhar"
              className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Share2 className="h-5 w-5" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {actionStatus && (
        <p
          role="status"
          aria-live="polite"
          className="glass-pill mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
        >
          <Check className="h-3.5 w-3.5 text-amber-900 dark:text-cta" aria-hidden />
          <span>{actionStatus}</span>
        </p>
      )}

      <ServiceAlertsSection select={(alerts) => busLineAlerts(alerts, focusedLine, currentRouteData?.route.routeId)} />

      {currentRouteData && currentRouteData.directions.length > 1 && (
        <div className="glass-card mt-3 rounded-[1.25rem] p-2.5" role="group" aria-label="Sentido da linha">
          <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-wide text-foreground/70">
            Sentido
          </span>
          <div className="grid grid-cols-2 gap-1.5 rounded-[1rem] bg-foreground/[0.06] p-1 dark:bg-white/[0.07]">
            {currentRouteData.directions.map((dir) => {
              const selected = dir.directionId === currentDirectionId;
              const label = dir.tripDetails?.tripName || (dir.directionId === 0 ? "Ida" : "Volta");
              return (
                <button
                  key={dir.directionId}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChangeLineDirection(focusedLine, dir.directionId)}
                  className={cn(
                    "glass-interactive flex min-h-11 min-w-0 flex-col justify-center rounded-[0.8rem] px-2.5 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "bg-white/90 font-semibold text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] ring-1 ring-foreground/10 dark:bg-white/18 dark:text-foreground dark:shadow-[0_2px_12px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.2)] dark:ring-white/20"
                      : "font-medium text-foreground/75 hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]",
                  )}
                >
                  <span className="block text-[10px] font-semibold uppercase tracking-wide">
                    {dir.directionId === 0 ? "Ida" : "Volta"}
                  </span>
                  <span className="block truncate text-xs leading-snug" title={label}>
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {(currentRouteData || !busError || disconnected) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div role="status">
            {freshCount > 0 && !disconnected ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-cta px-3 py-1 text-xs font-bold text-cta-foreground tabular-nums shadow-xs">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta-foreground opacity-65 motion-reduce:hidden" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-cta-foreground" />
                </span>
                <span>
                  Ao vivo · {freshCount === 1 ? "1 ônibus no mapa" : `${freshCount} ônibus no mapa`}
                </span>
              </span>
            ) : (
              <span className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-foreground/85">
                <span
                  className="h-2 w-2 shrink-0 rounded-full border border-foreground/50 bg-transparent"
                  aria-hidden
                />
                <span>
                  {disconnected
                    ? "Sem sinal ao vivo no momento"
                    : computedQuality === "empty"
                      ? emptyLabel
                      : (DATA_LABELS[computedQuality] ?? "Aguardando sinal")}
                </span>
              </span>
            )}
          </div>
          {(!disconnected || busLastUpdate) && (
            <span className="text-xs font-medium text-foreground/75 tabular-nums">
              {formatTimeAgo(busLastUpdate, now)}
            </span>
          )}
        </div>
      )}

      {isRealtimeFallback && !disconnected && (
        <p className="mt-1.5 text-xs font-medium text-amber-900 dark:text-amber-300">
          Conexão ao vivo interrompida. Consultando as posições a cada 15 segundos.
        </p>
      )}
      {hasCachedRoutes && (
        <p className="mt-1.5 text-xs text-foreground/75">
          Itinerário salvo no aparelho. A atualização ainda não foi confirmada.
        </p>
      )}
      {freshCount > 0 && ["mixed", "stale", "expired", "unknown", "unavailable"].includes(computedQuality) && (
        <p className="mt-1.5 text-xs font-medium text-amber-900 dark:text-amber-300">
          {DATA_LABELS[computedQuality]}. Posições antigas não confirmam a chegada do ônibus.
        </p>
      )}

      {headway && !disconnected && (
        <div className="mt-2.5">
          {headway.bunched ? (
            <p className="flex items-start gap-2 rounded-xl border border-amber-700/30 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                <strong className="font-bold">Comboio:</strong> {headway.summary}
              </span>
            </p>
          ) : (
            <p className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium tabular-nums text-foreground/85">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{headway.summary}</span>
            </p>
          )}
        </div>
      )}

      {currentRouteData && (
        <RouteReliabilityLine routeId={currentRouteData.route.routeId} tripId={currentDirection?.tripId} />
      )}

      {currentRouteData && (
        <LineTimetable
          key={currentRouteData.route.routeId}
          routeId={currentRouteData.route.routeId}
          directionId={currentDirectionId}
          stopId={isLoopTerminal ? null : selectedStopId}
          now={now}
        />
      )}

      {isBusLoading && <BusLoadingSkeleton />}

      {busError && !disconnected && (
        <div
          role="alert"
          className="mt-4 rounded-[1.25rem] border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive"
        >
          <p className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{busError}</span>
          </p>
          <button
            type="button"
            onClick={onRetryBus}
            className="glass-interactive mt-2.5 min-h-11 rounded-xl border border-current px-3.5 text-xs font-semibold"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {!isBusLoading && !busError && routeStops.length > 0 && (
        <section className="mt-5" aria-label="Paradas">
          <div className="flex items-baseline justify-between">
            <h3 className="text-xs font-semibold text-foreground/75">Paradas</h3>
            <span className="text-xs font-medium text-foreground/75 tabular-nums">{routeStops.length}</span>
          </div>
          <p className="mt-0.5 text-xs text-foreground/75">Toque em uma parada para ver horários</p>

          {nearest && selectedStopIndex < 0 && (
            <button
              type="button"
              onClick={() => openStop(nearest.index)}
              className="glass-card glass-interactive mt-2 flex min-h-14 w-full items-center gap-3 rounded-[1.25rem] px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LocateFixed className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-xs tabular-nums text-foreground/80">
                  Parada mais perto de você, {walkingLabel(nearest.meters)}
                </span>
                <span className="line-clamp-2 text-sm font-semibold leading-snug">{routeStops[nearest.index].name}</span>
              </span>
            </button>
          )}

          <div className="relative mt-2">
            <span
              className="pointer-events-none absolute bottom-6 left-[5px] top-6 w-0.5 rounded-full opacity-40"
              style={{ backgroundColor: lineAccentColor }}
              aria-hidden
            />
            <ol>
              {(vehiclesByAfterStop.get(-1) ?? []).map(renderVehicleMarker)}
              {routeStops.map((stop, index) => {
                const isEdge = index === 0 || index === routeStops.length - 1;
                const isSelected = index === selectedStopIndex;
                const isStopFavorite = favoriteStops.some((item) => item.stopId === stop.stopId);

                if (!showAllStops && !isEdge && !isSelected) {
                  const previousShown = index - 1 === 0 || index - 1 === selectedStopIndex;
                  if (!previousShown) return null;
                  let hidden = 0;
                  for (let i = index; i < routeStops.length - 1 && i !== selectedStopIndex; i++) {
                    hidden++;
                  }
                  const gapEnd = index + hidden - 1;
                  const gapVehicles: ProjectedVehicle[] = [];
                  for (let seg = index - 1; seg <= gapEnd; seg++) {
                    const segVehicles = vehiclesByAfterStop.get(seg);
                    if (segVehicles) gapVehicles.push(...segVehicles);
                  }
                  return (
                    <Fragment key={`gap:${index}`}>
                      {gapVehicles.map(renderVehicleMarker)}
                      <li className="relative pl-6">
                        <span
                          className="absolute left-[2px] top-[20px] h-2 w-2 rounded-full"
                          style={{ backgroundColor: lineAccentColor }}
                          aria-hidden
                        />
                        <button
                          type="button"
                          onClick={() => setShowAllStops(true)}
                          className="flex min-h-12 w-full items-center gap-2 border-b border-border/70 text-left text-sm text-foreground/75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="flex-1 tabular-nums">
                            {hidden === 1 ? "Mais 1 parada intermediária" : `Mais ${hidden} paradas intermediárias`}
                          </span>
                          <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
                        </button>
                      </li>
                    </Fragment>
                  );
                }

                const nextStopIsVisible =
                  index === routeStops.length - 1 ||
                  showAllStops ||
                  index + 1 === routeStops.length - 1 ||
                  index + 1 === selectedStopIndex;
                const vehiclesAfterThisStop = nextStopIsVisible
                  ? (vehiclesByAfterStop.get(index) ?? [])
                  : [];

                return (
                  <Fragment key={`${stop.stopId}:${index}`}>
                    <li className="relative pl-6" data-stop-id={stop.stopId}>
                      <span
                        className="absolute left-0 top-[18px] h-3 w-3 rounded-full border-2 bg-card"
                        style={{
                          borderColor: lineAccentColor,
                          backgroundColor: isEdge || isSelected ? lineAccentColor : undefined,
                        }}
                        aria-hidden
                      />
                      <button
                        type="button"
                        onClick={() => (isSelected ? onSelectStop(null) : openStop(index))}
                        aria-expanded={isSelected}
                        className={cn(
                          "flex min-h-12 w-full items-center gap-2 text-left text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          !isSelected && "border-b border-border/70",
                        )}
                      >
                        <span className={cn("line-clamp-2 min-w-0 flex-1 text-sm leading-snug", (isEdge || isSelected) && "font-semibold")}>
                          {stop.name}
                        </span>
                        <ChevronDown
                          className={cn(
                            "h-4 w-4 shrink-0 text-foreground/75 transition-transform motion-reduce:transition-none",
                            isSelected && "rotate-180",
                          )}
                          aria-hidden
                        />
                      </button>
                      {isSelected && currentRouteData && (
                        <>
                          <div className="flex flex-wrap gap-2 pb-2 pt-1">
                            <button
                              type="button"
                              aria-pressed={isStopFavorite}
                              onClick={() => handleToggleFavoriteStop(stop)}
                              className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Star
                                className={cn(
                                  "h-3.5 w-3.5 shrink-0",
                                  isStopFavorite && "fill-current text-amber-700 dark:text-cta",
                                )}
                                aria-hidden
                              />
                              <span>{isStopFavorite ? "Ponto favorito" : "Favoritar ponto"}</span>
                            </button>
                            {onOpenStopBoard && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenStopBoard({
                                    stopId: stop.stopId,
                                    name: stop.name,
                                    lat: stop.lat,
                                    lng: stop.lng,
                                    lines: [focusedLine],
                                  })
                                }
                                className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <LayoutList className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                <span>Ver todas as linhas neste ponto</span>
                              </button>
                            )}
                          </div>
                          <ArrivalPanel routeId={currentRouteData.route.routeId} stop={stop} now={now} />
                        </>
                      )}
                    </li>
                    {vehiclesAfterThisStop.map(renderVehicleMarker)}
                  </Fragment>
                );
              })}
            </ol>
          </div>

          {hasHiddenStops && (
            <button
              type="button"
              onClick={() => setShowAllStops(true)}
              className="glass-pill glass-interactive mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="tabular-nums">Ver todas as {routeStops.length} paradas</span>
            </button>
          )}

          {showAllStops && routeStops.length > 4 && (
            <button
              type="button"
              onClick={() => setShowAllStops(false)}
              className="glass-pill glass-interactive mt-3 flex min-h-11 w-full items-center justify-center px-4 text-sm font-medium text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Mostrar menos paradas
            </button>
          )}
        </section>
      )}
    </div>
  );
}
