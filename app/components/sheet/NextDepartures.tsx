"use client";

import { useQuery } from "@tanstack/react-query";
import { getStopBoardArrivals, nextDeparturesLabel, stopBoardQueryKey } from "@/lib/transport/stop-board";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";

// shortcut: one request per stop each minute, so only the first ones of a list show times. A batch endpoint lifts the limit.
export const LIVE_STOPS = 5;

/** The next departures of a stop in one line, or the fallback while they are not known. */
export default function NextDepartures({ stopId, live, fallback }: { stopId: number; live: boolean; fallback: string }) {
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
  return (
    <span className="block truncate text-xs tabular-nums text-foreground/75">
      {nextDeparturesLabel(query.data?.arrivals ?? [], now) || fallback}
    </span>
  );
}
