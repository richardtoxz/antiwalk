"use client";

import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import {
  formatRouteReliability,
  getRouteReliability,
} from "@/lib/transport/reliability";
import { usePageVisible } from "@/lib/transport/visibility";

const RELIABILITY_STALE_MS = 15 * 60_000;
const RELIABILITY_GC_MS = 30 * 60_000;

export interface RouteReliabilityLineProps {
  routeId?: number;
  tripId?: string | number | null;
}

/**
 * Displays one compact line with typical delay and headway for this route/direction
 * at the current time of day. Silently renders nothing when data is unavailable or both means are null.
 */
export default function RouteReliabilityLine({
  routeId,
  tripId,
}: RouteReliabilityLineProps) {
  const visible = usePageVisible();
  const enabled =
    visible &&
    typeof routeId === "number" &&
    Number.isSafeInteger(routeId) &&
    routeId > 0;

  const query = useQuery({
    queryKey: transportQueryKeys.bus.reliability(routeId, tripId),
    queryFn: ({ signal }) => getRouteReliability(routeId!, tripId, signal),
    enabled,
    staleTime: RELIABILITY_STALE_MS,
    gcTime: RELIABILITY_GC_MS,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    retry: false,
  });

  if (query.isError || !query.data) {
    return null;
  }

  const formatted = formatRouteReliability(query.data);
  if (!formatted) {
    return null;
  }

  return (
    <p
      className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs tabular-nums text-foreground/80"
      aria-label={
        formatted.basis
          ? `${formatted.summary} (${formatted.basis})`
          : formatted.summary
      }
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
        <History className="h-3.5 w-3.5 shrink-0 text-foreground/65" aria-hidden />
        <span>{formatted.summary}</span>
      </span>
      {formatted.basis && (
        <span className="text-[11px] text-foreground/65">
          ({formatted.basis})
        </span>
      )}
    </p>
  );
}
