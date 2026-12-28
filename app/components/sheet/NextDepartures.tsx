"use client";

import { useQuery } from "@tanstack/react-query";
import { timeWithDay } from "@/lib/transport/journeys";
import { getStopBoardArrivals, nextDeparturesLabel, stopBoardQueryKey } from "@/lib/transport/stop-board";
import { scheduledLabel, timetableDays } from "@/lib/transport/timetable";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { useStopTimetable } from "./StopTimetable";

// shortcut: one request per stop each minute, so only the first ones of a list show times. A batch endpoint lifts the limit.
export const LIVE_STOPS = 5;

/** The next departures of a stop in one line, or the fallback while they are not known. */
export default function NextDepartures({
  stopId,
  live,
  keepToday = false,
  fallback,
}: {
  stopId: number;
  live: boolean;
  /** Also keep the times of today on the device, to show them without internet. */
  keepToday?: boolean;
  fallback: string;
}) {
  const now = useVisibleClock();
  const visible = usePageVisible();
  const query = useQuery({
    queryKey: stopBoardQueryKey(stopId),
    queryFn: ({ signal }) => getStopBoardArrivals(stopId, signal),
    enabled: live && visible,
    staleTime: 30_000,
    refetchInterval: visible ? 60_000 : false,
    retry: false,
  });
  const today = useStopTimetable(stopId, timetableDays(now)[0].date, keepToday && live && visible && now > 0);
  const next = query.data?.next;
  return (
    <span className="block truncate text-xs tabular-nums text-foreground/75">
      {nextDeparturesLabel(query.data?.arrivals ?? [], now) ||
        (next && `Próximo: ${next.line} ${timeWithDay(next.arrivalAt, now)}`) ||
        scheduledLabel(today.data, now) ||
        fallback}
    </span>
  );
}
