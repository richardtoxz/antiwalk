"use client";

import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { getErrorMessage } from "@/lib/transport/hooks";
import { getArrivals, localTime, type Arrival } from "@/lib/transport/journeys";
import { nextBusLabel, ranOut, upcomingArrivals } from "@/lib/transport/stop-board";
import type { BusStop } from "@/lib/transport/types";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import { WheelchairBadge } from "./sheet/WheelchairBadge";

type ArrivalWithPunctuality = Arrival & {
  delayMinutes?: number | null;
  scheduledAt?: string | null;
};

function getPunctualityBadge(
  arrival: ArrivalWithPunctuality,
): { label: string; tone: "ontime" | "delayed" | "early" } | null {
  if (arrival.source !== "realtime") return null;

  let delayMinutes: number | null = null;
  if (
    typeof arrival.delayMinutes === "number" &&
    Number.isFinite(arrival.delayMinutes)
  ) {
    delayMinutes = Math.round(arrival.delayMinutes);
  } else if (arrival.scheduledAt) {
    const predicted = Date.parse(arrival.arrivalAt);
    const scheduled = Date.parse(arrival.scheduledAt);
    if (Number.isFinite(predicted) && Number.isFinite(scheduled)) {
      delayMinutes = Math.round((predicted - scheduled) / 60_000);
    }
  }

  if (delayMinutes === null) return null;
  if (delayMinutes >= 2) {
    return { label: `+${delayMinutes} min atraso`, tone: "delayed" };
  }
  if (delayMinutes <= -2) {
    return { label: `${Math.abs(delayMinutes)} min adiantado`, tone: "early" };
  }
  return { label: "No horário", tone: "ontime" };
}

function ArrivalSkeleton() {
  return (
    <div className="space-y-2 py-2" role="status">
      {[0, 1].map((i) => (
        <div
          key={i}
          className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-2"
        >
          <div className="flex-1 space-y-1.5">
            <div className="skeleton-shimmer h-3.5 w-28 rounded-md" aria-hidden />
            <div className="skeleton-shimmer h-3 w-40 rounded-md" aria-hidden />
          </div>
          <div
            className="skeleton-shimmer h-7 w-16 shrink-0 rounded-full"
            aria-hidden
          />
        </div>
      ))}
      <span className="sr-only">Consultando chegadas…</span>
    </div>
  );
}

function ArrivalPanelContent({
  routeId,
  stop,
  now,
}: {
  routeId: number;
  stop: BusStop;
  now: number;
}) {
  const visible = usePageVisible();
  const query = useQuery({
    queryKey: ["bus", "arrivals", routeId, stop.stopId],
    queryFn: ({ signal }) => getArrivals(stop.stopId, routeId, signal),
    enabled: visible,
    staleTime: 10_000,
    refetchInterval: visible ? 20_000 : false,
    retry: 1,
  });

  const referenceNow =
    now > 0
      ? now
      : query.data
        ? Date.parse(query.data.calculatedAt) || 0
        : 0;

  const arrivals = upcomingArrivals(query.data?.arrivals ?? [], referenceNow);
  const nextBus = nextBusLabel(query.data?.next, referenceNow, ", ");
  const outdated = Boolean(query.data && ranOut(query.data, referenceNow));

  return (
    <div
      className="mb-2 border-b border-border/70 pb-3 pt-1"
      role="region"
      aria-label={`Próximas chegadas em ${stop.name}`}
    >
      {(query.isLoading || (outdated && query.isFetching)) && <ArrivalSkeleton />}

      {query.error && (
        <div
          role="alert"
          className="my-1.5 rounded-xl border border-amber-800/35 bg-amber-500/15 p-3 text-sm text-amber-950 dark:border-amber-400/35 dark:text-amber-200"
        >
          <p>{getErrorMessage(query.error)}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="glass-interactive mt-2 inline-flex min-h-11 items-center rounded-xl border border-current px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {query.data && (
        <>
          {query.data.realtimeStatus !== "available" && (
            <p className="pb-1.5 text-xs font-medium text-amber-900 dark:text-amber-300">
              Sem confirmação ao vivo. Os horários abaixo são os programados.
            </p>
          )}
          {referenceNow > 0 &&
            referenceNow - Date.parse(query.data.calculatedAt) > 60_000 && (
              <p className="pb-1.5 text-xs font-medium text-amber-900 dark:text-amber-300">
                A consulta está antiga. Conecte-se para atualizar.
              </p>
            )}

          {arrivals.length > 0 ? (
            <ul className="space-y-1.5 pt-0.5">
              {arrivals.map((arrival, i) => {
                const live = arrival.source === "realtime";
                const arrivalTs = Date.parse(arrival.arrivalAt);
                const minutes =
                  referenceNow > 0 && Number.isFinite(arrivalTs)
                    ? Math.ceil((arrivalTs - referenceNow) / 60_000)
                    : arrival.minutes;
                const punctuality = getPunctualityBadge(
                  arrival as ArrivalWithPunctuality,
                );
                const countdown =
                  minutes <= 0 ? "Agora" : `em ${minutes} min`;

                return (
                  <li
                    key={`${arrival.routeId}:${arrival.tripId}:${arrival.arrivalAt}:${i}`}
                    className="flex min-h-12 items-center gap-3 rounded-xl border border-border/50 bg-foreground/[0.04] px-2.5 py-2 dark:bg-white/[0.05]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold tabular-nums text-foreground">
                          Linha {arrival.line}
                        </span>
                        {live ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-cta px-2 py-0.5 text-[11px] font-bold text-cta-foreground">
                            <span
                              className="relative flex h-2 w-2"
                              aria-hidden
                            >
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
                        {punctuality && (
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                              punctuality.tone === "delayed"
                                ? "bg-amber-500/20 text-amber-950 dark:text-amber-200"
                                : punctuality.tone === "early"
                                  ? "bg-sky-500/18 text-sky-950 dark:text-sky-200"
                                  : "bg-emerald-500/18 text-emerald-950 dark:text-emerald-200",
                            )}
                          >
                            {punctuality.label}
                          </span>
                        )}
                        <WheelchairBadge accessible={arrival.wheelchairAccessible} />
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-foreground/75">
                        {arrival.headsign}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span
                        className={cn(
                          "block text-sm font-bold tabular-nums",
                          live
                            ? "text-amber-900 dark:text-cta"
                            : "text-foreground",
                        )}
                      >
                        {countdown}
                      </span>
                      <span className="block text-xs font-medium tabular-nums text-foreground/75">
                        {localTime(arrival.arrivalAt)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : outdated && query.isFetching ? null : (
            <p className="rounded-xl border border-border/70 bg-foreground/[0.04] px-3 py-2.5 text-sm text-foreground/80 dark:bg-white/[0.05]">
              {outdated
                ? "Os ônibus da última consulta já passaram."
                : "Nenhuma chegada prevista nas próximas duas horas."}
              {nextBus && ` O próximo ônibus é o ${nextBus}.`}
            </p>
          )}

          {query.data.notice && (
            <p className="pt-1.5 text-xs text-foreground/75">
              {query.data.notice}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function ArrivalPanelWithClock({
  routeId,
  stop,
}: {
  routeId: number;
  stop: BusStop;
}) {
  const now = useVisibleClock();
  return <ArrivalPanelContent routeId={routeId} stop={stop} now={now} />;
}

export interface ArrivalPanelProps {
  routeId: number;
  stop: BusStop;
  /** Optional shared clock timestamp (ms). When passed, avoids subscribing an extra useVisibleClock listener. */
  now?: number;
}

/** Next arrivals at one stop, shown inline under that stop in the line's stop list. */
export default function ArrivalPanel({
  routeId,
  stop,
  now,
}: ArrivalPanelProps) {
  if (now !== undefined) {
    return <ArrivalPanelContent routeId={routeId} stop={stop} now={now} />;
  }
  return <ArrivalPanelWithClock routeId={routeId} stop={stop} />;
}
