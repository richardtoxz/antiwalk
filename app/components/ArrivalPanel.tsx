"use client";

import { useQuery } from "@tanstack/react-query";
import { getErrorMessage } from "@/lib/transport/hooks";
import { getArrivals, localTime } from "@/lib/transport/journeys";
import type { BusStop } from "@/lib/transport/types";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";

function ArrivalSkeleton() {
  return (
    <div className="space-y-2 py-2" role="status">
      {[0, 1].map((i) => (
        <div key={i} className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-2">
          <div className="flex-1 space-y-1.5">
            <div className="skeleton-shimmer h-3.5 w-28 rounded-md" aria-hidden />
            <div className="skeleton-shimmer h-3 w-40 rounded-md" aria-hidden />
          </div>
          <div className="skeleton-shimmer h-7 w-16 shrink-0 rounded-full" aria-hidden />
        </div>
      ))}
      <span className="sr-only">Consultando chegadas…</span>
    </div>
  );
}

/** Next arrivals at one stop, shown inline under that stop in the line's stop list. */
export default function ArrivalPanel({ routeId, stop }: { routeId: number; stop: BusStop }) {
  const visible = usePageVisible();
  const now = useVisibleClock();
  const query = useQuery({
    queryKey: ["bus", "arrivals", routeId, stop.stopId],
    queryFn: ({ signal }) => getArrivals(stop.stopId, routeId, signal),
    enabled: visible,
    staleTime: 10000,
    refetchInterval: visible ? 20000 : false,
    retry: 1,
  });

  const arrivals = (query.data?.arrivals || []).filter(
    (a) =>
      Date.parse(a.arrivalAt) >= now - 30000 &&
      (a.source === "scheduled" || (a.observedAt && now - Date.parse(a.observedAt) <= 45000)),
  );

  return (
    <div
      className="mb-2 border-b border-border/60 pb-3 pt-1"
      role="region"
      aria-label={`Próximas chegadas em ${stop.name}`}
    >
      {query.isLoading && <ArrivalSkeleton />}

      {query.error && (
        <div
          role="status"
          className="my-1.5 rounded-xl border border-amber-700/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:border-amber-400/30 dark:text-amber-300"
        >
          <p>{getErrorMessage(query.error)}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="glass-interactive mt-2 inline-flex min-h-11 items-center rounded-xl border border-current px-3 text-xs font-semibold"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {query.data && (
        <>
          {query.data.realtimeStatus !== "available" && (
            <p className="pb-1.5 text-xs text-amber-800 dark:text-amber-400">
              Sem confirmação ao vivo. Os horários abaixo são os programados.
            </p>
          )}
          {now - Date.parse(query.data.calculatedAt) > 60000 && (
            <p className="pb-1.5 text-xs text-amber-800 dark:text-amber-400">
              A consulta está antiga. Conecte-se para atualizar.
            </p>
          )}

          {arrivals.length > 0 ? (
            <ul className="space-y-1.5 pt-0.5">
              {arrivals.map((arrival, i) => {
                const live = arrival.source === "realtime";
                const minutes = Math.ceil((Date.parse(arrival.arrivalAt) - now) / 60000);
                return (
                  <li
                    key={`${arrival.routeId}:${arrival.tripId}:${arrival.arrivalAt}:${i}`}
                    className="flex min-h-12 items-center gap-3 rounded-xl px-2 py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold tabular-nums text-foreground">
                          Linha {arrival.line}
                        </span>
                        {live ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-cta px-2 py-0.5 text-[11px] font-bold text-cta-foreground">
                            <span className="h-1.5 w-1.5 rounded-full bg-cta-foreground" aria-hidden />
                            <span>Ao vivo</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-border bg-muted/70 px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                            Programado
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {arrival.headsign}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span
                        className={cn(
                          "block text-sm font-bold tabular-nums",
                          live ? "text-amber-800 dark:text-cta" : "text-foreground"
                        )}
                      >
                        {minutes <= 0 ? "Agora" : `${minutes} min`}
                      </span>
                      <span className="block text-xs tabular-nums text-muted-foreground">
                        {localTime(arrival.arrivalAt)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-border/60 bg-muted/40 px-3 py-2.5 text-sm text-muted-foreground">
              Nenhuma chegada prevista nas próximas duas horas.
            </p>
          )}

          {query.data.notice && <p className="pt-1.5 text-xs text-muted-foreground">{query.data.notice}</p>}
        </>
      )}
    </div>
  );
}
