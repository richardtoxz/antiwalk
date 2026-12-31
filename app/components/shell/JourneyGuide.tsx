"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Bell, Bike, Bus, Check, ChevronDown, Footprints, Share2, TrainFront, X } from "lucide-react";
import {
  formatDurationMinutes,
  getOptionBikeMeters,
  getOptionDepartureAt,
  minutesBetween,
  summarizeJourneyFare,
} from "@/lib/navigation/journey-fare";
import {
  busToLeaveFor,
  journeyMoments,
  journeyStopsToWatch,
  nextBusNote,
  otherLinesNote,
  ownArrival,
  watchedStop,
  type JourneyMoment,
  type WatchedStop,
} from "@/lib/navigation/journey-guide";
import { shareJourneyOption } from "@/lib/navigation/journey-share";
import { clockWithDay, getTripArrivals, localTime, type Arrival, type JourneyOption, type Place } from "@/lib/transport/journeys";
import { getStopBoardArrivals, stopBoardQueryKey } from "@/lib/transport/stop-board";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import { useWalkRemaining } from "@/lib/hooks/useWalkRemaining";
import { WALK_ARRIVED_METERS } from "@/lib/navigation/walk-progress";
import WalkProgress from "../WalkProgress";
import BoardingAlerts from "../sheet/BoardingAlerts";
import { useTransientStatus } from "../sheet/useTransientStatus";

const LIVE_REFRESH_MS = 60_000;
// How long the server keeps a boarding alert.
const BOARDING_ALERT_MS = 60 * 60_000;
const MODE_ICONS = { walk: Footprints, bike: Bike, bus: Bus, metro: TrainFront };
const BUTTON =
  "glass-interactive min-h-11 rounded-xl px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const clock = (at: number) => localTime(new Date(at).toISOString());

/** The live arrivals of the journey's buses at its stops, for those with recent GPS. */
function useLiveArrivals(journey: JourneyOption, now: number) {
  const visible = usePageVisible();
  const watched = journeyStopsToWatch(journey, now);
  const results = useQueries({
    queries: watched.map(({ routeId, tripId, stopId }) => ({
      queryKey: ["bus", "trip-arrivals", routeId, tripId, stopId],
      queryFn: ({ signal }: { signal: AbortSignal }) => getTripArrivals(routeId, tripId, stopId, signal),
      staleTime: LIVE_REFRESH_MS / 2,
      refetchInterval: visible ? LIVE_REFRESH_MS : (false as const),
      retry: false,
    })),
  });
  return (stop: WatchedStop) => {
    const index = watched.findIndex(({ tripId, stopId }) => tripId === stop.tripId && stopId === stop.stopId);
    return ownArrival(results[index]?.data?.arrivals ?? [], stop);
  };
}

/** Every bus coming to the stop where the passenger waits, when other lines serve them too. */
function useWaitingBoard(current: JourneyMoment | undefined) {
  const visible = usePageVisible();
  const stopId = current?.step === "board" && current.leg.otherLines?.length ? (current.leg.from.stopId ?? 0) : 0;
  const { data } = useQuery({
    queryKey: stopBoardQueryKey(stopId),
    queryFn: ({ signal }) => getStopBoardArrivals(stopId, signal),
    enabled: stopId > 0,
    staleTime: LIVE_REFRESH_MS / 2,
    refetchInterval: visible ? LIVE_REFRESH_MS : false,
    retry: false,
  });
  return stopId > 0 ? data?.arrivals : undefined;
}

function MomentRow({ moment, now, current, board }: { moment: JourneyMoment; now: number; current?: boolean; board?: Arrival[] }) {
  const Icon = MODE_ICONS[moment.mode];
  const minutes = Math.ceil((moment.until - now) / 60_000);
  const nextBus = moment.step === "board" ? nextBusNote(moment.leg) : null;
  const otherLines = current && moment.step === "board" ? otherLinesNote(moment.leg, now, board) : null;
  return (
    <>
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
          current ? "bg-cta/25 text-foreground" : "bg-foreground/[0.07] text-foreground/75",
        )}
      >
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("break-words leading-snug", current ? "text-base font-bold" : "text-sm font-semibold")}>
          {moment.title}
        </p>
        <p className="mt-0.5 break-words text-xs text-foreground/80 tabular-nums">
          {[moment.detail, `${clock(moment.until)}${moment.live ? " ao vivo" : ""}`].filter(Boolean).join(" · ")}
        </p>
        {otherLines && <p className="mt-0.5 break-words text-xs text-foreground/80 tabular-nums">{otherLines}</p>}
        {nextBus && (current || nextBus.last) && (
          <p className={cn("mt-0.5 break-words text-xs text-foreground/80 tabular-nums", nextBus.last && "font-semibold")}>
            {nextBus.text}
          </p>
        )}
        {moment.missed && (
          <p className="mt-1 text-xs font-semibold text-red-800 dark:text-red-300">
            Você deve chegar depois dele. Veja outras rotas.
          </p>
        )}
      </div>
      {current && minutes < 24 * 60 && (
        <span className="shrink-0 text-right text-base font-bold tabular-nums">{formatDurationMinutes(minutes)}</span>
      )}
    </>
  );
}

export default function JourneyGuide({
  journey,
  origin,
  destination,
  className,
  onOtherRoutes,
  onAlightAlert,
  onClose,
}: {
  journey: JourneyOption;
  origin: Place | null;
  destination: Place | null;
  className: string;
  onOtherRoutes: () => void;
  /** Starts following a bus, by line and vehicle, to warn before a stop. False when it is not on the map. */
  onAlightAlert: (busKey: string, stopId: number) => boolean;
  onClose: () => void;
}) {
  const now = useVisibleClock();
  const [open, setOpen] = useState(false);
  const stepsId = useId();
  const currentRow = useRef<HTMLLIElement>(null);
  const { message, announce } = useTransientStatus();
  const liveArrival = useLiveArrivals(journey, now);
  const moments = journeyMoments(journey, (stop) => {
    const arrival = liveArrival(stop);
    return arrival ? Date.parse(arrival.arrivalAt) : null;
  });
  const index = moments.findIndex((moment) => moment.until > now);
  const current = moments[index];
  const next = current && moments[index + 1];
  const waitingBoard = useWaitingBoard(current);
  // Past the planned arrival, whoever walks slower may still be on the last walk.
  const walkLeg = (current ?? moments.at(-1))?.leg;
  const walk = walkLeg?.mode === "walk" ? walkLeg : null;
  const { meters: walkRemaining, canFollow, follow } = useWalkRemaining(walk);
  const stillWalking = !current && walkRemaining !== null && walkRemaining > WALK_ARRIVED_METERS;
  const boarding = [current, next].find((moment) => moment?.step === "board" && moment.until - now < BOARDING_ALERT_MS);
  const leaving = busToLeaveFor(journey, now);
  const boardLeg = leaving?.leg ?? boarding?.leg;
  const boardStop = boardLeg && watchedStop(boardLeg, "from");
  const alightStop = current?.step === "alight" ? watchedStop(current.leg, "to") : null;
  const ridingVehicle = alightStop && liveArrival(alightStop)?.vehicleId;
  const fare = summarizeJourneyFare(journey);
  const departure = getOptionDepartureAt(journey);
  const arrival = current ? moments[moments.length - 1].until : Date.parse(journey.arrivalAt);
  const notices = [
    "Horários previstos. Só os marcados com ao vivo vêm do GPS.",
    journey.legs.some((leg) => leg.mode === "walk" && leg.walkingRoute !== "geoapify") &&
      "Há caminhadas aproximadas. Confira os acessos a pé.",
    getOptionBikeMeters(journey) > 0 && "Bike Brasília: trajeto estimado e aluguel à parte.",
    journey.legs.some((leg) => leg.mode === "metro" && leg.source === "estimated") && "Metrô-DF com grade estimada.",
  ].filter(Boolean);

  useEffect(() => {
    if (open) currentRow.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const share = async () => {
    const result = await shareJourneyOption(journey, origin?.name, destination?.name);
    if (result === "copied") announce("Resumo copiado!");
    else if (result === "failed") announce("Não foi possível compartilhar agora.");
  };

  const alertAlighting = (stop: WatchedStop) => {
    if (!onAlightAlert(`${current?.leg.line}:${ridingVehicle}`, stop.stopId)) {
      announce("Ônibus sem posição no mapa. Tente de novo em instantes.");
    }
  };

  return (
    <section aria-label="Guia da viagem" data-map-inset="guide" className={cn(className, "p-4 text-sm")}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold tabular-nums text-foreground/80">
          {departure && `${clockWithDay(departure, now)} → `}
          {clock(arrival)}
          {departure && ` · ${formatDurationMinutes(minutesBetween(Date.parse(departure), arrival))}`}
          {fare.formattedFare && ` · ${fare.formattedFare}`}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar rota"
          className={cn(BUTTON, "-mr-2 -mt-3 flex w-11 shrink-0 items-center justify-center px-0")}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {current && !open && (
        <div aria-live="polite" aria-atomic="true" className="flex items-start gap-3">
          <MomentRow moment={current} now={now} current board={waitingBoard} />
        </div>
      )}
      {!current && (
        <p role="status" className="text-base font-bold">
          {stillWalking ? `Continue até ${walk?.to.name}` : "Pelo horário, você já chegou."}
        </p>
      )}
      {walk?.distanceMeters != null && (current || stillWalking) && (
        <WalkProgress
          meters={walkRemaining ?? walk.distanceMeters}
          total={walk.distanceMeters}
          remaining={walkRemaining !== null}
          className="mt-3"
        />
      )}
      {walk && current && canFollow && (
        <button type="button" onClick={follow} className={cn(BUTTON, "mt-2 w-full border border-foreground/18 bg-background/60")}>
          Ver quanto falta pelo GPS
        </button>
      )}
      {next && !open && (
        <p className="mt-2 break-words text-xs text-foreground/80">
          <span className="font-semibold">Depois:</span> {next.title}
          {next.missed && " · você deve chegar depois dele"}
        </p>
      )}

      {open && (
        <div
          id={stepsId}
          role="group"
          aria-label="Passos da viagem"
          tabIndex={0}
          className="mt-3 max-h-[38dvh] overflow-y-auto border-t pr-3 border-foreground/10 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ol className="flex flex-col gap-3">
            {moments.map((moment, i) => (
              <li
                key={i}
                ref={i === index ? currentRow : undefined}
                aria-current={i === index ? "step" : undefined}
                className={cn("flex items-start gap-3", current && i < index && "opacity-60")}
              >
                <MomentRow moment={moment} now={now} current={i === index} board={waitingBoard} />
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-foreground/75">{notices.join(" ")}</p>
        </div>
      )}

      {boardStop && (
        <BoardingAlerts
          key={boardStop.stopId}
          stopId={boardStop.stopId}
          stopName={boardLeg.from.name}
          arrivals={[{ routeId: Number(boardStop.routeId), line: boardLeg.line ?? "" }]}
          now={now}
          planned={leaving?.planned}
        />
      )}
      {alightStop && ridingVehicle && (
        <button
          type="button"
          onClick={() => alertAlighting(alightStop)}
          className={cn(BUTTON, "mt-3 flex w-full items-center justify-center gap-2 bg-cta/25")}
        >
          <Bell className="h-4 w-4" aria-hidden />
          Avisar para descer
        </button>
      )}

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? stepsId : undefined}
          onClick={() => setOpen(!open)}
          className={cn(BUTTON, "flex flex-1 items-center justify-center gap-1.5 border border-foreground/18 bg-background/60")}
        >
          {open ? "Fechar passos" : "Ver passos"}
          <ChevronDown className={cn("h-4 w-4", open && "rotate-180")} aria-hidden />
        </button>
        <button type="button" onClick={onOtherRoutes} className={cn(BUTTON, "border border-foreground/18 bg-background/60")}>
          Outras rotas
        </button>
        <button
          type="button"
          onClick={() => void share()}
          aria-label="Compartilhar viagem"
          className={cn(BUTTON, "flex w-11 shrink-0 items-center justify-center border border-foreground/18 bg-background/60 px-0")}
        >
          <Share2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {message && (
        <p role="status" className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold">
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {message}
        </p>
      )}
    </section>
  );
}
