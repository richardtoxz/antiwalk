"use client";

import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import { formatDistanceMeters, formatDurationMinutes } from "@/lib/navigation/journey-fare";
import { nearbyBusesState, type StopBoardResult } from "@/lib/navigation/next-bus";
import { CURRENT_LOCATION, clockWithDay, type Place } from "@/lib/transport/journeys";
import { mayAskAgain } from "@/lib/transport/http";
import { getNearbyPlaces } from "@/lib/transport/nearby";
import { getStopBoardArrivals, minutesUntil, stopBoardQueryKey } from "@/lib/transport/stop-board";
import { usePageVisible } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import LineChip from "../LineChip";
import SourceBadge from "../sheet/SourceBadge";
import { LIVE_STOPS } from "../sheet/NextDepartures";

// As far as the planner itself walks to a stop: 2 km by the streets.
const RADIUS_METERS = 1500;
const BUTTON =
  "glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-foreground/20 bg-background/75 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const CARD = "glass-card rounded-[1.25rem] p-3.5 text-sm leading-relaxed";

/** What passes around the origin when there is no route to show, so the search never ends in nothing. */
export default function NearbyBuses({
  origin,
  now,
  ruledOut,
  onRequest = false,
  onOpenStop,
}: {
  origin: Place;
  now: number;
  /** The server knows they do not get there, instead of having failed to tell. */
  ruledOut: boolean;
  /** Ask only when the passenger does: the server just refused a search for being one too many. */
  onRequest?: boolean;
  onOpenStop: (stop: FavoriteStop) => void;
}) {
  const visible = usePageVisible();
  const [asked, setAsked] = useState(!onRequest);
  const enabled = ({ state }: { state: { error: unknown; errorUpdatedAt: number } }) => asked && visible && mayAskAgain(state);
  const places = useQuery({
    queryKey: ["journey", "nearby-stops", origin.lat, origin.lng],
    queryFn: ({ signal }) =>
      getNearbyPlaces(origin.lat, origin.lng, { radius: RADIUS_METERS, limit: LIVE_STOPS, kinds: ["bus"] }, signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const stops = (places.data?.places ?? []).flatMap((place) => (place.stopId ? [{ ...place, stopId: place.stopId }] : []));
  const boards = useQueries({
    queries: stops.map(({ stopId }) => ({
      queryKey: stopBoardQueryKey(stopId),
      queryFn: ({ signal }: { signal: AbortSignal }) => getStopBoardArrivals(stopId, signal),
      staleTime: 30_000,
      enabled,
      refetchInterval: 60_000,
      retry: false,
    })),
  });
  const results = stops.map((stop, index): StopBoardResult => ({ stop, board: boards[index].data, error: boards[index].error }));
  const state = nearbyBusesState(places, results, now);
  const here = origin.name === CURRENT_LOCATION ? "você" : origin.name;

  const retry = () => {
    if (places.error || !boards.length) void places.refetch();
    for (const board of boards) if (board.error) void board.refetch();
  };

  // As tall as the panel, so the scroll to the results still reaches them when the buses arrive after it.
  return (
    <section aria-labelledby="nearby-buses-title" className="mt-5 md:min-h-[70dvh]">
      <h3 id="nearby-buses-title" className="break-words text-base font-semibold tracking-[-0.01em]">
        Próximos ônibus perto de {here}
      </h3>
      {state.kind === "buses" && (
        <p className="mt-1 text-xs font-medium leading-relaxed text-amber-950 dark:text-amber-200">
          {ruledOut
            ? "Estes ônibus não levam direto ao seu destino."
            : "Não temos como confirmar se estes ônibus vão até o seu destino. Confira o sentido antes de embarcar."}
        </p>
      )}
      <div role="status" className="mt-2.5">
        {!asked && (
          <div className={CARD}>
            <button type="button" onClick={() => setAsked(true)} className={BUTTON}>
              Ver ônibus perto
            </button>
          </div>
        )}
        {state.kind === "buses" && <span className="sr-only">Ônibus encontrados perto de {here}.</span>}
        {asked && state.kind === "loading" && (
          <>
            <span className="sr-only">Procurando ônibus perto de {here}…</span>
            <div className="skeleton-shimmer h-16 w-full rounded-[1.25rem]" aria-hidden />
          </>
        )}
        {state.kind === "no-stop" && (
          <p className={CARD}>Não encontramos parada de ônibus a até 1,5 km. Escolha no mapa outro ponto de partida.</p>
        )}
        {state.kind === "no-bus" && (
          <p className={CARD}>
            Não encontramos horários de ônibus nas paradas mais perto. Escolha no mapa outro ponto de partida ou tente mais tarde.
          </p>
        )}
        {state.kind === "failed" && (
          <div className={CARD}>
            <p>Não foi possível ver os ônibus perto de {here} agora. Tente de novo em instantes.</p>
            <button
              type="button"
              onClick={retry}
              className={cn(BUTTON, "mt-3")}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              <span>Ver ônibus perto</span>
            </button>
          </div>
        )}
      </div>
      {state.kind === "buses" && (
        <ul className="space-y-2">
          {state.buses.map(({ stop, arrival }) => {
            const minutes = minutesUntil(arrival, now);
            return (
              <li key={`${arrival.tripId}:${arrival.arrivalAt}`}>
                <button
                  type="button"
                  onClick={() =>
                    onOpenStop({
                      stopId: stop.stopId!,
                      name: stop.name,
                      lat: stop.lat,
                      lng: stop.lng,
                      lines: stop.lines ?? [],
                      distanceMeters: stop.distanceMeters,
                    })
                  }
                  className="glass-card glass-interactive flex min-h-16 w-full items-center gap-3 rounded-[1.25rem] px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <LineChip line={arrival.line} color={null} />
                      <SourceBadge source={arrival.source} />
                    </span>
                    <span className="mt-1 line-clamp-2 text-xs font-medium text-foreground/80">Sentido {arrival.headsign}</span>
                    <span className="mt-0.5 line-clamp-2 text-xs text-foreground/75">
                      {stop.name} · cerca de {formatDistanceMeters(stop.distanceMeters)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-bold tabular-nums">
                      {minutes <= 0 ? "Agora" : `em ${formatDurationMinutes(minutes)}`}
                    </span>
                    <span className="block text-xs font-medium tabular-nums text-foreground/75">
                      {clockWithDay(arrival.arrivalAt, now)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
