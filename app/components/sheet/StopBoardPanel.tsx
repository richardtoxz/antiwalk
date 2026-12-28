"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Accessibility, AlertCircle, AlertTriangle, Check, Clock, MapPin, RefreshCw, Star, X } from "lucide-react";
import {
  readFavoriteStops,
  readFavoriteStopsOnServer,
  subscribeFavoriteStops,
  toggleFavoriteStop,
} from "@/lib/navigation/favorite-stops";
import { getErrorMessage } from "@/lib/transport/hooks";
import { localTime } from "@/lib/transport/journeys";
import { walkingLabel } from "@/lib/transport/nearby";
import { wheelchairLabel } from "@/lib/transport/quality";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import {
  analyzeArrivalsHeadway,
  evaluateCatchability,
  getStopBoardArrivals,
  getStopInfrastructure,
  stopBoardQueryKey,
  stopInfrastructureLabel,
  walkingMinutesFromMeters,
  type CatchabilityResult,
} from "@/lib/transport/stop-board";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import LineChip from "../LineChip";
import BoardingAlerts from "./BoardingAlerts";
import { WheelchairBadge } from "./WheelchairBadge";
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
  onSelectLine: (line: string, stopId?: number) => void;
  onFocusLocation?: (lat: number, lng: number) => void;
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
  return label ? <p className="mt-2 text-xs text-foreground/75">{label}</p> : null;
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
  const [lineFilterState, setLineFilterState] = useState<{ stopId: number; line: string | null }>({
    stopId: stop.stopId,
    line: null,
  });
  const [wantsAccessible, setWantsAccessible] = useState(false);

  const query = useQuery({
    queryKey: stopBoardQueryKey(stop.stopId),
    queryFn: ({ signal }) => getStopBoardArrivals(stop.stopId, signal),
    enabled: visible,
    staleTime: 15_000,
    refetchInterval: visible ? 30_000 : false,
    retry: 1,
  });

  const referenceNow =
    now > 0
      ? now
      : query.data
        ? Date.parse(query.data.calculatedAt) || 0
        : 0;

  const arrivals = useMemo(() => {
    const raw = query.data?.arrivals ?? [];
    return raw
      .filter((arrival) => {
        if (referenceNow <= 0) return true;
        const arrivalTs = Date.parse(arrival.arrivalAt);
        const notPast = Number.isFinite(arrivalTs) && arrivalTs >= referenceNow - 30_000;
        const freshRealtime =
          arrival.source === "scheduled" ||
          (Boolean(arrival.observedAt) &&
            Number.isFinite(Date.parse(arrival.observedAt!)) &&
            referenceNow - Date.parse(arrival.observedAt!) <= 120_000);
        return notPast && freshRealtime;
      })
      .sort((a, b) => {
        const tsA = Date.parse(a.arrivalAt);
        const tsB = Date.parse(b.arrivalAt);
        if (Number.isFinite(tsA) && Number.isFinite(tsB) && tsA !== tsB) {
          return tsA - tsB;
        }
        return a.minutes - b.minutes;
      });
  }, [query.data, referenceNow]);

  const availableLines = useMemo(
    () => [...new Set(arrivals.map((a) => a.line.trim()).filter(Boolean))],
    [arrivals],
  );

  const activeLineFilter =
    lineFilterState.stopId === stop.stopId &&
    lineFilterState.line !== null &&
    availableLines.includes(lineFilterState.line)
      ? lineFilterState.line
      : null;

  // Without a single vehicle that says so, the filter would only hide everything.
  const hasAccessibilityData = arrivals.some((arrival) => typeof arrival.wheelchairAccessible === "boolean");
  const onlyAccessible = hasAccessibilityData && wantsAccessible;

  const filteredArrivals = useMemo(
    () =>
      arrivals.filter(
        (arrival) =>
          (!activeLineFilter || arrival.line.trim() === activeLineFilter) &&
          (!onlyAccessible || arrival.wheelchairAccessible === true),
      ),
    [arrivals, activeLineFilter, onlyAccessible],
  );

  // Run bunching detection when viewing a single line (explicitly filtered or sole line at this stop).
  const filteredHeadway = useMemo(() => {
    if (onlyAccessible || (!activeLineFilter && availableLines.length !== 1)) return null;
    const normalized = filteredArrivals.map((arrival) => {
      const arrivalTs = Date.parse(arrival.arrivalAt);
      const minutes =
        referenceNow > 0 && Number.isFinite(arrivalTs)
          ? Math.ceil((arrivalTs - referenceNow) / 60_000)
          : arrival.minutes;
      return { minutes, arrivalAt: arrival.arrivalAt };
    });
    return analyzeArrivalsHeadway(normalized);
  }, [onlyAccessible, activeLineFilter, availableLines.length, filteredArrivals, referenceNow]);

  const isFavorite = favoriteStops.some((item) => item.stopId === stop.stopId);
  const walkMinutes = walkingMinutesFromMeters(stop.distanceMeters);
  const hasDistance =
    stop.distanceMeters !== undefined &&
    Number.isFinite(stop.distanceMeters) &&
    stop.distanceMeters >= 0;

  const handleToggleFavorite = () => {
    const mergedLines = [...new Set([...(stop.lines ?? []), ...availableLines])];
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
          {(hasDistance || availableLines.length > 0) && (
            <p className="mt-0.5 text-xs font-medium text-foreground/75 tabular-nums">
              {hasDistance && <span>{walkingLabel(stop.distanceMeters!)}</span>}
              {hasDistance && availableLines.length > 0 && <span> · </span>}
              {availableLines.length > 0 && (
                <span>
                  {availableLines.length === 1 ? "1 linha prevista" : `${availableLines.length} linhas previstas`}
                </span>
              )}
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

      <StopShelter stopId={stop.stopId} />

      <BoardingAlerts key={stop.stopId} stopId={stop.stopId} arrivals={filteredArrivals} now={now} />

      {query.isLoading && <StopBoardSkeleton />}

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

      {query.data && !query.isLoading && (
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

          {(availableLines.length >= 2 || hasAccessibilityData) && (
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Filtrar chegadas"
            >
              {availableLines.length >= 2 && (
                <>
                  <button
                    type="button"
                    aria-pressed={activeLineFilter === null}
                    onClick={() => setLineFilterState({ stopId: stop.stopId, line: null })}
                    className={cn(
                      "glass-interactive inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      activeLineFilter === null
                        ? "bg-foreground text-background shadow-xs"
                        : "glass-pill text-foreground",
                    )}
                  >
                    Todas
                  </button>
                  {availableLines.map((line) => {
                    const selected = activeLineFilter === line;
                    return (
                      <button
                        key={line}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setLineFilterState({
                            stopId: stop.stopId,
                            line: selected ? null : line,
                          })
                        }
                        className={cn(
                          "glass-interactive inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selected
                            ? "bg-foreground text-background shadow-xs"
                            : "glass-pill text-foreground",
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

          {filteredHeadway?.bunched && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-amber-700/30 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{filteredHeadway.summary}</span>
            </div>
          )}

          {filteredArrivals.length > 0 ? (
            <ul className="space-y-2" aria-label="Próximas chegadas">
              {filteredArrivals.map((arrival, index) => {
                const live = arrival.source === "realtime";
                const arrivalTs = Date.parse(arrival.arrivalAt);
                const minutes =
                  referenceNow > 0 && Number.isFinite(arrivalTs)
                    ? Math.ceil((arrivalTs - referenceNow) / 60_000)
                    : arrival.minutes;
                const countdown = minutes <= 0 ? "Agora" : `em ${minutes} min`;
                const catchability = evaluateCatchability(minutes, walkMinutes);
                const access = wheelchairLabel(arrival.wheelchairAccessible);

                return (
                  <li key={`${arrival.routeId}:${arrival.tripId}:${arrival.arrivalAt}:${index}`}>
                    <button
                      type="button"
                      onClick={() => onSelectLine(arrival.line, stop.stopId)}
                      aria-label={`Abrir linha ${arrival.line} sentido ${arrival.headsign} focando ${stop.name}, ${countdown}${access ? `, ${access.toLowerCase()}` : ""}`}
                      className="glass-card glass-interactive flex min-h-16 w-full items-center gap-3 rounded-[1.25rem] px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <LineChip line={arrival.line} color={null} textColor={null} />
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
                        <span className="mt-1 block truncate text-xs font-medium text-foreground/80">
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
              <p className="font-semibold text-foreground">Nenhuma chegada prevista agora</p>
              <p className="mt-1 text-xs leading-relaxed text-foreground/75">
                Não encontramos chegadas previstas nas próximas duas horas para este ponto.
              </p>
              {stop.lines && stop.lines.length > 0 && (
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
    </section>
  );
}
