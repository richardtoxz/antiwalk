"use client";

import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import { getRouteReliability, reliabilityLabel } from "@/lib/transport/reliability";

/** Usual delay and interval of a line at this hour. Shows nothing without enough history. */
export default function RouteReliabilityLine({ routeId, tripId }: { routeId: number; tripId?: string | number }) {
  const { data } = useQuery({
    queryKey: transportQueryKeys.bus.reliability(routeId, tripId),
    queryFn: ({ signal }) => getRouteReliability(routeId, tripId, signal),
    staleTime: 15 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const label = data && reliabilityLabel(data);
  if (!label) return null;
  return (
    <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed tabular-nums text-foreground/80">
      <History className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      {label}
    </p>
  );
}
