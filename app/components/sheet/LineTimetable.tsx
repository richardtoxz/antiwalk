"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { localTime } from "@/lib/transport/journeys";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import {
  departuresByHour,
  getLineTimetable,
  remainingDeparturesLabel,
  timetableDays,
} from "@/lib/transport/timetable";
import { cn } from "@/lib/utils";
import TimetableCard, { TimetableNote } from "./TimetableCard";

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
  const days = timetableDays(now);
  const date = days.some((day) => day.date === chosen) ? chosen! : days[0].date;
  const today = useTimetable(routeId, days[0].date, stopId, now > 0);
  const shown = useTimetable(routeId, date, stopId, open);
  const pick = (data: typeof today.data) => data?.directions.find((d) => d.directionId === directionId);
  const direction = pick(shown.data);
  const summary = pick(today.data);

  if (!summary && !today.isLoading && !today.error && !open) return null;
  return (
    <TimetableCard
      title="Quadro de horários"
      summary={
        today.error && !summary
          ? "Não foi possível buscar os horários. Toque para tentar de novo"
          : today.isPending || today.isPlaceholderData
            ? "Buscando horários…"
            : remainingDeparturesLabel(summary?.departures ?? [], now)
      }
      open={open}
      onToggle={() => setOpen(!open)}
      days={days}
      date={date}
      onPickDate={setChosen}
    >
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
          <TimetableNote data={shown.data} />
        </div>
      )}
    </TimetableCard>
  );
}
