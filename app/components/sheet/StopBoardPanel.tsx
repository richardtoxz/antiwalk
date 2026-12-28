"use client";

import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Accessibility, AlertCircle, AlertTriangle, Check, Clock, MapPin, RefreshCw, Route, Share2, Star, X } from "lucide-react";
import {
  readFavoriteStops,
  readFavoriteStopsOnServer,
  subscribeFavoriteStops,
  toggleFavoriteStop,
} from "@/lib/navigation/favorite-stops";
import { getErrorMessage } from "@/lib/transport/hooks";
import { getArrivals, localTime, type Arrival, type Place } from "@/lib/transport/journeys";
import { walkingLabel } from "@/lib/transport/nearby";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import {
  analyzeArrivalsHeadway,
  canBoard,
  evaluateCatchability,
  getStopBoardArrivals,
  getStopInfrastructure,
  minutesUntil,
  nextBusLabel,
  ranOut,
  stopBoardQueryKey,
  stopInfrastructureLabel,
  upcomingArrivals,
  walkingMinutesFromMeters,
  type CatchabilityResult,
} from "@/lib/transport/stop-board";
import { timetableDays } from "@/lib/transport/timetable";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import LineChip from "../LineChip";
import BoardingAlerts from "./BoardingAlerts";
import { WheelchairBadge } from "./WheelchairBadge";
import StopTimetable, { useStopTimetable } from "./StopTimetable";
import { useTransientStatus } from "./useTransientStatus";

export interface StopBoardStop {
  stopId: number;
  name: string;
  lat: number;
  lng: number;
  lines?: string[];
  distanceMeters?: number;
}

export interface StopBoardPanelProps {
  stop: StopBoardStop;
  onClose: () => void;
  onSelectLine: (line: string, stopId?: number, tripId?: number) => void;
  onFocusLocation?: (lat: number, lng: number) => void;
  onPlanToPlace?: (place: Place) => void;
  onShare?: () => Promise<"shared" | "copied" | "failed">;
  now?: number;
}

function catchabilityBadgeClass(status: CatchabilityResult["status"]): string {
  switch (status) {
    case "missed":
      return "bg-destructive/15 text-destructive";
    case "hurry":
      return "bg-amber-500/20 text-amber-950 dark:bg-amber-400/20 dark:text-amber-200";
    case "leave-in":
      return "bg-emerald-500/18 text-emerald-950 dark:bg-emerald-400/18 dark:text-emerald-200";
    case "plenty":
      return "bg-foreground/[0.08] text-foreground/85 dark:bg-white/[0.1]";
  }
}

function StopShelter({ stopId }: { stopId: number }) {
  const { data } = useQuery({
    queryKey: transportQueryKeys.bus.stopInfrastructure(stopId),
    queryFn: ({ signal }) => getStopInfrastructure(stopId, signal),
    staleTime: Infinity,
    retry: false,
  });
  const label = data && stopInfrastructureLabel(data);
  return label ? <p className="text-xs text-foreground/75">{label}</p> : null;
}

function StopBoardSkeleton() {
  return (
    <div className="mt-4 space-y-2.5" role="status">
      <div className="flex gap-2">
        <div className="skeleton-shimmer h-10 w-16 rounded-full" aria-hidden />
        <div className="skeleton-shimmer h-10 w-16 rounded-full" aria-hidden />
        <div className="skeleton-shimmer h-10 w-16 rounded-full" aria-hidden />
      </div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="glass-card flex min-h-16 items-center justify-between gap-3 rounded-[1.25rem] p-3">
          <div className="flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <div className="skeleton-shimmer h-6 w-16 rounded-full" aria-hidden />
              <div className="skeleton-shimmer h-5 w-14 rounded-full" aria-hidden />
            </div>
            <div className="skeleton-shimmer h-3.5 w-3/4 rounded-md" aria-hidden />
          </div>
          <div className="space-y-1.5 text-right">
            <div className="skeleton-shimmer h-4 w-14 rounded-md" aria-hidden />
            <div className="skeleton-shimmer ml-auto h-3 w-10 rounded-md" aria-hidden />
          </div>
        </div>
      ))}
      <span className="sr-only">Consultando chegadas neste ponto…</span>
    </div>
  );
}

/** Multi-line departure board for a single bus stop (corridor view). */
export default function StopBoardPanel({
  stop,
  onClose,
  onSelectLine,
  onFocusLocation,
  onPlanToPlace,
  onShare,
  now: nowProp,
}: StopBoardPanelProps) {
  const visible = usePageVisible();
  const clockNow = useVisibleClock();
  const now = nowProp ?? clockNow;
  const favoriteStops = useSyncExternalStore(
    subscribeFavoriteStops,
    readFavoriteStops,
    readFavoriteStopsOnServer,
  );
  const { message: statusMessage, announce: announceStatus } = useTransientStatus();
  const [chosen, setChosen] = useState<{ stopId: number; line: string; routeId: number } | null>(null);
  const [wantsAccessible, setWantsAccessible] = useState(false);

  const lineFilter = chosen?.stopId === stop.stopId ? chosen : null;
  const polling = { staleTime: 15_000, refetchInterval: visible ? 30_000 : false, retry: 1 } as const;
  const board = useQuery({
    queryKey: stopBoardQueryKey(stop.stopId),
    queryFn: ({ signal }) => getStopBoardArrivals(stop.stopId, signal),
    ...polling,
    enabled: visible && lineFilter === null,
  });
  const ofLine = (board.data?.arrivals ?? []).filter(({ line }) => line === lineFilter?.line);
  const lineArrivals = useQuery({
    queryKey: transportQueryKeys.bus.arrivals(lineFilter?.routeId ?? 0, stop.stopId),
    queryFn: ({ signal }) => getArrivals(stop.stopId, lineFilter!.routeId, signal),
    // What the board had, until the answer of the line comes.
    placeholderData: ofLine.length > 0 && board.data ? { ...board.data, arrivals: ofLine } : undefined,
    ...polling,
    enabled: visible && lineFilter !== null,
  });
  const query = lineFilter ? lineArrivals : board;

  // The board has the next 12 buses, only a few minutes at a busy stop. The timetable, asked for below, has every line.
  const today = useStopTimetable(stop.stopId, timetableDays(now)[0].date, now > 0);
  const routeIds = new Map(
    [...(board.data?.arrivals ?? []), ...(today.data?.lines ?? [])].map(({ line, routeId }) => [line, routeId]),
  );
  const boardLines = [...new Set(board.data?.arrivals.map(({ line }) => line))];
  const otherLines = [...routeIds.keys()]
    .filter((line) => !boardLines.includes(line))
    .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
  const chooseLine = (line: string | null) =>
    setChosen(line ? { stopId: stop.stopId, line, routeId: routeIds.get(line)! } : null);

  const referenceNow =
    now > 0
      ? now
      : query.data
        ? Date.parse(query.data.calculatedAt) || 0
        : 0;

  const isBoardable = (arrival: Arrival) => lineFilter === null || canBoard(arrival, today.data);
  const arrivals = upcomingArrivals(query.data?.arrivals ?? [], referenceNow).filter(isBoardable);
  const next = query.data?.next;
  const nextBus = nextBusLabel(next && isBoardable(next) ? next : null, referenceNow, ", ");
  const outdated = Boolean(query.data && ranOut(query.data, referenceNow));
  const isLoading = query.isLoading || (outdated && query.isFetching);

  // Without a single vehicle that says so, the filter would only hide everything.
  const hasAccessibilityData = arrivals.some((arrival) => typeof arrival.wheelchairAccessible === "boolean");
  const onlyAccessible = hasAccessibilityData && wantsAccessible;

  const filteredArrivals = arrivals.filter((arrival) => !onlyAccessible || arrival.wheelchairAccessible === true);

  // Run bunching detection when viewing a single line (explicitly filtered or sole line at this stop).
  const oneLine = !onlyAccessible && new Set(arrivals.map((arrival) => arrival.line)).size === 1;
  // Buses to different places, like both directions at a terminal, are not a convoy.
  const oneWay = new Set(arrivals.map((arrival) => arrival.headsign)).size === 1;
  const headway = oneLine && oneWay ? analyzeArrivalsHeadway(arrivals) : null;

  const isFavorite = favoriteStops.some((item) => item.stopId === stop.stopId);
  const walkMinutes = walkingMinutesFromMeters(stop.distanceMeters);
  const hasDistance =
    stop.distanceMeters !== undefined &&
    Number.isFinite(stop.distanceMeters) &&
    stop.distanceMeters >= 0;

  const handleToggleFavorite = () => {
    const mergedLines = [...new Set([...(stop.lines ?? []), ...boardLines])];
    const result = toggleFavoriteStop({
      stopId: stop.stopId,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
      lines: mergedLines,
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

  const handleShare = async () => {
    const result = await onShare?.();
    if (result === "copied") announceStatus("Link copiado!");
    else if (result === "failed") announceStatus("Não foi possível copiar o link");
  };

  return (
    <section aria-label={`Painel de embarque de ${stop.name}`}>
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-foreground/70">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-800 dark:text-cta" aria-hidden />
            <span>Painel da parada</span>
          </p>
          <h2 className="mt-0.5 line-clamp-2 text-base font-semibold leading-snug text-foreground" title={stop.name}>
            {stop.name}
          </h2>
          {(hasDistance || routeIds.size > 0) && (
            <p className="mt-0.5 text-xs font-medium text-foreground/75 tabular-nums">
              {hasDistance && <span>{walkingLabel(stop.distanceMeters!)}</span>}
              {hasDistance && routeIds.size > 0 && <span> · </span>}
              {routeIds.size > 0 && <span>{routeIds.size === 1 ? "1 linha hoje" : `${routeIds.size} linhas hoje`}</span>}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {onFocusLocation && (
            <button
              type="button"
              onClick={() => onFocusLocation(stop.lat, stop.lng)}
              aria-label="Centralizar ponto no mapa"
              title="Centralizar ponto no mapa"
              className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MapPin className="h-4 w-4" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleFavorite}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? "Remover ponto dos favoritos" : "Favoritar ponto"}
            title={isFavorite ? "Remover ponto dos favoritos" : "Favoritar ponto"}
            className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Star
              className={cn("h-5 w-5", isFavorite && "fill-current text-amber-700 dark:text-cta")}
              aria-hidden
            />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel da parada"
            className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>

      {statusMessage && (
        <p
          role="status"
          aria-live="polite"
          className="glass-pill mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
        >
          <Check className="h-3.5 w-3.5 text-amber-900 dark:text-cta" aria-hidden />
          <span>{statusMessage}</span>
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {onPlanToPlace && (
          <button
            type="button"
            onClick={() => onPlanToPlace({ kind: "bus", stopId: stop.stopId, name: stop.name, lat: stop.lat, lng: stop.lng })}
            className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Route className="h-4 w-4" aria-hidden />
            Rota até aqui
          </button>
        )}
        {onShare && (
          <button
            type="button"
            onClick={handleShare}
            className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Share2 className="h-4 w-4" aria-hidden />
            Compartilhar
          </button>
        )}
        <StopShelter stopId={stop.stopId} />
      </div>

      <BoardingAlerts key={stop.stopId} stopId={stop.stopId} stopName={stop.name} arrivals={filteredArrivals} now={now} />

      {board.data && (routeIds.size >= 2 || hasAccessibilityData) && (
        <div
          className="scrollbar-none -mx-4 mt-3.5 flex gap-1.5 overflow-x-auto px-4 py-0.5 md:mx-0 md:flex-wrap md:px-0 [&>*]:shrink-0"
          role="group"
          aria-label="Filtrar chegadas"
        >
          {routeIds.size >= 2 && (
            <>
              <button
                type="button"
                aria-pressed={lineFilter === null}
                onClick={() => chooseLine(null)}
                className={cn(
                  "glass-interactive inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  lineFilter === null ? "bg-foreground text-background shadow-xs" : "glass-pill text-foreground",
                )}
              >
                Todas
              </button>
              {otherLines.length > 0 && (
                <select
                  aria-label="Escolher outra linha deste ponto"
                  value={lineFilter && otherLines.includes(lineFilter.line) ? lineFilter.line : ""}
                  onChange={(event) => chooseLine(event.target.value || null)}
                  className={cn(
                    "min-h-11 rounded-full px-3 text-base font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    lineFilter && otherLines.includes(lineFilter.line)
                      ? "bg-foreground text-background shadow-xs"
                      : "glass-pill text-foreground",
                  )}
                >
                  <option value="">Outra linha</option>
                  {otherLines.map((line) => (
                    <option key={line} value={line}>
                      {line}
                    </option>
                  ))}
                </select>
              )}
              {boardLines.map((line) => {
                const selected = lineFilter?.line === line;
                return (
                  <button
                    key={line}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => chooseLine(selected ? null : line)}
                    className={cn(
                      "glass-interactive inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "bg-foreground text-background shadow-xs" : "glass-pill text-foreground",
                    )}
                  >
                    {line}
                  </button>
                );
              })}
            </>
          )}
          {hasAccessibilityData && (
            <button
              type="button"
              aria-pressed={onlyAccessible}
              onClick={() => setWantsAccessible(!onlyAccessible)}
              className={cn(
                "glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                onlyAccessible ? "bg-foreground text-background shadow-xs" : "glass-pill text-foreground",
              )}
            >
              <Accessibility className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Só acessíveis
            </button>
          )}
        </div>
      )}

      {isLoading && <StopBoardSkeleton />}

      {query.error && (
        <div
          role="alert"
          className="mt-4 rounded-[1.25rem] border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive"
        >
          <p className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{getErrorMessage(query.error)}</span>
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="glass-interactive mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-current px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            <span>Tentar novamente</span>
          </button>
        </div>
      )}

      {query.data && !isLoading && (
        <div className="mt-3.5 space-y-3">
          {query.data.realtimeStatus !== "available" && (
            <p className="text-xs font-medium text-amber-900 dark:text-amber-300">
              Sem confirmação ao vivo. Os horários abaixo são os programados.
            </p>
          )}
          {referenceNow > 0 && referenceNow - Date.parse(query.data.calculatedAt) > 60_000 && (
            <p className="text-xs font-medium text-amber-900 dark:text-amber-300">
              A consulta está antiga. Atualizando assim que o sinal voltar.
            </p>
          )}

          {headway?.bunched && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-amber-700/30 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{headway.summary}</span>
            </div>
          )}

          {filteredArrivals.length > 0 ? (
            <ul className="space-y-2" aria-label="Próximas chegadas">
              {filteredArrivals.map((arrival, index) => {
                const live = arrival.source === "realtime";
                const minutes = minutesUntil(arrival, referenceNow);
                const countdown = minutes <= 0 ? "Agora" : `em ${minutes} min`;
                const catchability = evaluateCatchability(minutes, walkMinutes);

                return (
                  <li key={`${arrival.routeId}:${arrival.tripId}:${arrival.arrivalAt}:${index}`}>
                    <button
                      type="button"
                      onClick={() => onSelectLine(arrival.line, stop.stopId, arrival.tripId)}
                      className="glass-card glass-interactive flex min-h-16 w-full items-center gap-3 rounded-[1.25rem] px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <LineChip line={arrival.line} color={null} />
                          {live ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-cta px-2 py-0.5 text-[11px] font-bold text-cta-foreground">
                              <span className="relative flex h-2 w-2" aria-hidden>
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta-foreground opacity-60 motion-reduce:hidden" />
                                <span className="relative inline-flex h-2 w-2 rounded-full bg-cta-foreground" />
                              </span>
                              <span>Ao vivo</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-foreground/[0.07] px-2 py-0.5 text-[11px] font-semibold text-foreground/80 dark:bg-white/[0.09]">
                              <Clock className="h-3 w-3 shrink-0" aria-hidden />
                              <span>Programado</span>
                            </span>
                          )}
                          <WheelchairBadge accessible={arrival.wheelchairAccessible} />
                          {catchability && (
                            <span
                              className={cn(
                                "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                                catchabilityBadgeClass(catchability.status),
                              )}
                            >
                              {catchability.label}
                            </span>
                          )}
                        </span>
                        <span className="mt-1 line-clamp-2 text-xs font-medium text-foreground/80">
                          {arrival.headsign}
                        </span>
                      </span>

                      <span className="shrink-0 text-right">
                        <span
                          className={cn(
                            "block text-sm font-bold tabular-nums",
                            live ? "text-amber-900 dark:text-cta" : "text-foreground",
                          )}
                        >
                          {countdown}
                        </span>
                        <span className="block text-xs font-medium tabular-nums text-foreground/75">
                          {localTime(arrival.arrivalAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : onlyAccessible ? (
            <div className="glass-card rounded-[1.25rem] p-3.5 text-sm text-foreground/80">
              <p className="font-semibold text-foreground">Nenhuma chegada acessível prevista</p>
              <p className="mt-1 text-xs leading-relaxed text-foreground/75">
                Não há veículos confirmados como acessíveis com os filtros atuais.
              </p>
              <button
                type="button"
                onClick={() => setWantsAccessible(false)}
                className="glass-pill glass-interactive mt-3 inline-flex min-h-11 items-center justify-center px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Mostrar todas as chegadas
              </button>
            </div>
          ) : (
            <div className="glass-card rounded-[1.25rem] p-3.5 text-sm text-foreground/80">
              <p className="font-semibold text-foreground">
                {outdated ? "Os ônibus da última consulta já passaram" : "Nenhuma chegada prevista agora"}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-foreground/75">
                {outdated
                  ? "Sem uma resposta nova, veja os horários do dia abaixo."
                  : nextBus
                    ? `O próximo ônibus é o ${nextBus}.`
                    : `Não encontramos chegadas ${lineFilter ? `da linha ${lineFilter.line} ` : ""}nas próximas duas horas neste ponto.`}
              </p>
              {!lineFilter && stop.lines && stop.lines.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Linhas conhecidas neste ponto">
                  {stop.lines.map((line) => (
                    <button
                      key={line}
                      type="button"
                      onClick={() => onSelectLine(line, stop.stopId)}
                      className="glass-pill glass-interactive inline-flex min-h-11 items-center justify-center px-3.5 text-xs font-bold tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {line}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {query.data.notice && (
            <p className="text-xs text-foreground/75">{query.data.notice}</p>
          )}
        </div>
      )}

      {/* The timetable of today is kept, so it also opens without internet. */}
      <StopTimetable key={`timetable:${stop.stopId}`} stopId={stop.stopId} line={lineFilter?.line ?? null} now={now} onSelectLine={onSelectLine} />
    </section>
  );
}
