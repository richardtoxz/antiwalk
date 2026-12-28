"use client";

import { useId, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronDown } from "lucide-react";
import { localTime } from "@/lib/transport/journeys";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import {
  departuresByHour,
  getLineTimetable,
  remainingDeparturesLabel,
  timetableDays,
} from "@/lib/transport/timetable";
import { cn } from "@/lib/utils";

function useTimetable(routeId: number, date: string, stopId: number | null, enabled = true) {
  return useQuery({
    queryKey: transportQueryKeys.bus.timetable(routeId, date, stopId),
    queryFn: ({ signal }) => getLineTimetable(routeId, date, stopId, signal),
    enabled,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

/** All the times of a line in a day, at the selected stop or at the first one. */
export default function LineTimetable({
  routeId,
  directionId,
  stopId,
  now,
}: {
  routeId: number;
  directionId: number;
  stopId: number | null;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const contentId = useId();
  const days = timetableDays(now);
  const date = days.some((day) => day.date === chosen) ? chosen! : days[0].date;
  const today = useTimetable(routeId, days[0].date, stopId, now > 0);
  const shown = useTimetable(routeId, date, stopId, open);
  const pick = (data: typeof today.data) => data?.directions.find((d) => d.directionId === directionId);
  const direction = pick(shown.data);
  const summary = pick(today.data);

  if (!summary && !today.isLoading && !open) return null;
  return (
    <section aria-label="Quadro de horários" className="glass-card mt-3 rounded-[1.25rem]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onClick={() => setOpen(!open)}
        className="glass-interactive flex min-h-14 w-full items-center gap-3 rounded-[1.25rem] px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CalendarClock className="h-5 w-5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Quadro de horários</span>
          <span className="block text-xs tabular-nums text-foreground/80">
            {summary ? remainingDeparturesLabel(summary.departures, now) : "Buscando horários…"}
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div id={contentId} className="px-3.5 pb-3.5">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dia">
            {days.map((day) => (
              <button
                key={day.date}
                type="button"
                aria-pressed={day.date === date}
                onClick={() => setChosen(day.date)}
                className={cn(
                  "glass-interactive inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  day.date === date ? "bg-foreground text-background shadow-xs" : "glass-pill text-foreground",
                )}
              >
                {day.label}
              </button>
            ))}
          </div>

          {shown.error && !direction ? (
            <p role="alert" className="mt-3 text-xs font-medium">
              Não foi possível buscar os horários agora.
            </p>
          ) : (
            <div aria-busy={shown.isFetching} className={cn("mt-3", shown.isPlaceholderData && "opacity-50")}>
              <p className="text-xs text-foreground/80">
                {stopId === null ? "Saídas do ponto inicial" : "Previsão de passagem"}
                {direction?.stopName && `: ${direction.stopName}`}
              </p>
              {direction && direction.departures.length > 0 ? (
                <dl className="mt-2 divide-y divide-border/50">
                  {departuresByHour(direction.departures).map(([hour, departures]) => (
                    <div key={hour} className="flex gap-3 py-1.5 text-sm tabular-nums">
                      <dt className="w-8 shrink-0 font-bold">{hour}h</dt>
                      <dd className="flex flex-wrap gap-x-3 gap-y-1">
                        {departures.map((departure) => (
                          <time
                            key={departure}
                            dateTime={departure}
                            className={cn(Date.parse(departure) < now && "text-foreground/60 line-through")}
                          >
                            {localTime(departure)}
                          </time>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="mt-2 text-sm font-semibold">
                  {shown.isFetching ? "Buscando horários…" : "Sem saídas neste dia"}
                </p>
              )}
              <p className="mt-2 text-xs text-foreground/75">
                {shown.data?.holiday
                  ? "Feriado: os ônibus seguem a tabela de domingo."
                  : "Horários programados. Podem mudar em feriados."}
                {shown.data?.unconfirmed && " Parte das viagens tem calendário especial e não aparece aqui."}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
