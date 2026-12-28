"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { localTime } from "@/lib/transport/journeys";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import {
  departuresByHour,
  getStopTimetable,
  remainingDeparturesLabel,
  stopDepartures,
  timetableDays,
} from "@/lib/transport/timetable";
import { cn } from "@/lib/utils";
import LineChip from "../LineChip";
import TimetableCard, { TimetableNote } from "./TimetableCard";

export function useStopTimetable(stopId: number, date: string, enabled: boolean) {
  return useQuery({
    queryKey: transportQueryKeys.bus.stopTimetable(stopId, date),
    queryFn: ({ signal }) => getStopTimetable(stopId, date, signal),
    enabled,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

/** Every bus of a day at a stop, one hour at a time: a busy stop has hundreds. */
export default function StopTimetable({
  stopId,
  line,
  now,
  onSelectLine,
}: {
  stopId: number;
  /** Only this line, when the board is filtered. */
  line: string | null;
  now: number;
  onSelectLine: (line: string, stopId?: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [chosenHour, setChosenHour] = useState<string | null>(null);
  const days = timetableDays(now);
  const date = days.some((day) => day.date === chosenDate) ? chosenDate! : days[0].date;
  const today = useStopTimetable(stopId, days[0].date, now > 0);
  const shown = useStopTimetable(stopId, date, open);

  const departures = stopDepartures(shown.data, line);
  const hours = departuresByHour(departures.map((departure) => departure.at));
  const next = hours.find(([, times]) => times.some((at) => Date.parse(at) >= now)) ?? hours[0];
  const hour = (hours.find(([value]) => value === chosenHour) ?? next)?.[0];

  if (!today.data && !today.isLoading && !open) return null;
  return (
    <TimetableCard
      title="Horários do dia"
      summary={
        today.data
          ? remainingDeparturesLabel(stopDepartures(today.data, line).map((departure) => departure.at), now)
          : "Buscando horários…"
      }
      open={open}
      onToggle={() => setOpen(!open)}
      days={days}
      date={date}
      onPickDate={setChosenDate}
    >
      {shown.error && !shown.data ? (
        <p role="alert" className="mt-3 text-xs font-medium">
          Não foi possível buscar os horários agora.
        </p>
      ) : (
        <div aria-busy={shown.isFetching} className={cn("mt-3", shown.isPlaceholderData && "opacity-50")}>
          {hour ? (
            <>
              <label className="flex items-center justify-between gap-3 text-xs font-semibold">
                {line ? `Linha ${line}, das` : "Das"}
                <select
                  value={hour}
                  onChange={(event) => setChosenHour(event.target.value)}
                  className="min-h-11 flex-1 rounded-xl border border-foreground/20 bg-background/65 px-3 text-base tabular-nums text-foreground focus:bg-background/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {hours.map(([value, times]) => (
                    <option key={value} value={value}>
                      {value}h às {String(Number(value) + 1).padStart(2, "0")}h ({times.length} ônibus)
                    </option>
                  ))}
                </select>
              </label>
              <ul className="mt-2 divide-y divide-border/50">
                {departures
                  .filter((departure) => localTime(departure.at).startsWith(hour))
                  .map((departure, index) => (
                    <li key={`${departure.at}:${departure.line}:${index}`}>
                      <button
                        type="button"
                        onClick={() => onSelectLine(departure.line, stopId)}
                        aria-label={`${localTime(departure.at)}, linha ${departure.line} para ${departure.headsign}. Abrir linha`}
                        className="glass-interactive flex min-h-11 w-full items-center gap-2.5 rounded-xl py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <time
                          dateTime={departure.at}
                          className={cn(
                            "w-11 shrink-0 text-sm font-bold tabular-nums",
                            Date.parse(departure.at) < now && "font-medium text-foreground/60 line-through",
                          )}
                        >
                          {localTime(departure.at)}
                        </time>
                        <LineChip line={departure.line} color={null} />
                        <span className="min-w-0 truncate text-xs text-foreground/80">{departure.headsign}</span>
                      </button>
                    </li>
                  ))}
              </ul>
            </>
          ) : (
            <p className="text-sm font-semibold">
              {shown.isFetching ? "Buscando horários…" : "Sem saídas neste dia"}
            </p>
          )}
          <TimetableNote data={shown.data} />
        </div>
      )}
    </TimetableCard>
  );
}
