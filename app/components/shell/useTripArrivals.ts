import { useQueries } from "@tanstack/react-query";
import type { WatchedStop } from "@/lib/navigation/journey-guide";
import { mayAskAgain } from "@/lib/transport/http";
import { getTripArrivals } from "@/lib/transport/journeys";
import { usePageVisible } from "@/lib/transport/visibility";

export const LIVE_REFRESH_MS = 60_000;

/** The latest arrivals of some trips at their stops, asked again each minute. */
export function useTripArrivals(watched: WatchedStop[]) {
  const visible = usePageVisible();
  const results = useQueries({
    queries: watched.map(({ routeId, tripId, stopId }) => ({
      queryKey: ["bus", "trip-arrivals", routeId, tripId, stopId],
      queryFn: ({ signal }: { signal: AbortSignal }) => getTripArrivals(routeId, tripId, stopId, signal),
      staleTime: LIVE_REFRESH_MS / 2,
      enabled: ({ state }: { state: { error: unknown; errorUpdatedAt: number } }) => visible && mayAskAgain(state),
      refetchInterval: LIVE_REFRESH_MS,
      retry: false,
    })),
  });
  return (stop: WatchedStop | null) =>
    results[watched.findIndex(({ tripId, stopId }) => tripId === stop?.tripId && stopId === stop?.stopId)]?.data;
}
