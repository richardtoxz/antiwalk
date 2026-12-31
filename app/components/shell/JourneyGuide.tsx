"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, Bike, Bus, ArrowLeft, Check, ChevronDown, Footprints, Search, Share2, TrainFront, X } from "lucide-react";
import {
  formatDurationMinutes,
  getOptionBikeMeters,
  getOptionDepartureAt,
  minutesBetween,
  summarizeJourneyFare,
} from "@/lib/navigation/journey-fare";
import {
  busToLeaveFor,
  currentMoment,
  journeyHeadline,
  journeyMoments,
  journeyStopsToWatch,
  nextBusNote,
  otherLinesNote,
  ownArrival,
  watchedStop,
  type JourneyMoment,
  type WatchedStop,
} from "@/lib/navigation/journey-guide";
import type { JourneyStage } from "@/lib/navigation/journey-map";
import { shareJourneyOption } from "@/lib/navigation/journey-share";
import { CURRENT_LOCATION, clockWithDay, localTime, type Arrival, type JourneyLeg, type JourneyOption, type Place } from "@/lib/transport/journeys";
import { getStopBoardArrivals, stopBoardQueryKey } from "@/lib/transport/stop-board";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import { useWalkRemaining } from "@/lib/hooks/useWalkRemaining";
import { WALK_ARRIVED_METERS } from "@/lib/navigation/walk-progress";
import WalkProgress from "../WalkProgress";
import LineChip from "../LineChip";
import BoardingAlerts from "../sheet/BoardingAlerts";
import SheetHandle, { JOURNEY_CARD, TripLine } from "../sheet/SheetHandle";
import { JOURNEY_SHEET, useDraggableSheet, type SnapPoint } from "../sheet/useDraggableSheet";
import { useTransientStatus } from "../sheet/useTransientStatus";
import { LIVE_REFRESH_MS, useTripArrivals } from "./useTripArrivals";

// How long the server keeps a boarding alert.
const BOARDING_ALERT_MS = 60 * 60_000;
const MODE_ICONS = { walk: Footprints, bike: Bike, bus: Bus, metro: TrainFront };
const BUTTON =
  "glass-interactive min-h-11 rounded-xl px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const clock = (at: number) => localTime(new Date(at).toISOString());

/** The live arrivals of the journey's buses at its stops, for those with recent GPS. */
function useLiveArrivals(journey: JourneyOption, now: number) {
  const latest = useTripArrivals(journeyStopsToWatch(journey, now));
  return (stop: WatchedStop) => ownArrival(latest(stop)?.arrivals ?? [], stop);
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

function MomentRow({
  moment,
  now,
  current,
  leaves,
  board,
}: {
  moment: JourneyMoment;
  now: number;
  current?: boolean;
  /** The time left is to leave, not to walk: it goes with those words instead of beside the walk. */
  leaves?: boolean;
  board?: Arrival[];
}) {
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
        <p
          className={cn(
            "mt-0.5 break-words tabular-nums",
            leaves ? "text-sm font-semibold" : "text-xs text-foreground/80",
          )}
        >
          {[leaves ? (minutes <= 1 ? "Saia agora" : `Saia em ${formatDurationMinutes(minutes)}`) : moment.detail, `${clock(moment.until)}${moment.live ? " ao vivo" : ""}`].filter(Boolean).join(" · ")}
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
      {current && !leaves && minutes < 24 * 60 && (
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
  phone,
  aside,
  onAside,
  onSnap,
  onStage,
  onOtherRoutes,
  onAlightAlert,
  onClose,
}: {
  journey: JourneyOption;
  origin: Place | null;
  destination: Place | null;
  className: string;
  /** On phones it is a card at the bottom, the only one over the map. */
  phone: boolean;
  /** There, only a way back to it stays while something else is open. */
  aside: boolean;
  onAside: (aside: boolean) => void;
  onSnap: (snap: SnapPoint) => void;
  /** Tells the map what the passenger does now. */
  onStage: (stage: JourneyStage) => void;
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
  const contentRef = useRef<HTMLDivElement>(null);
  const [fullHeight, setFullHeight] = useState(JOURNEY_SHEET.points.full);
  const layout = useMemo(
    () => ({ ...JOURNEY_SHEET, points: { ...JOURNEY_SHEET.points, full: fullHeight } }),
    [fullHeight],
  );
  const { sheetRef, currentSnap, sheetStyle, snapTo, toggle, sheetHandlers, handleKeyDown } = useDraggableSheet({
    isDesktop: !phone,
    isMobileDraggable: phone && !aside,
    selectionKey: "",
    layout,
    onSnap,
  });
  const collapsed = phone && currentSnap === "peek";
  // Open all the way, the card is no taller than its steps. They change with the clock, which draws it again.
  useLayoutEffect(() => {
    const content = contentRef.current;
    const last = content?.lastElementChild;
    const most = JOURNEY_SHEET.points.full;
    if (!phone || !open || !content || !last || !sheetRef.current) return setFullHeight(most);
    const needed =
      last.getBoundingClientRect().bottom -
      sheetRef.current.getBoundingClientRect().top +
      content.scrollTop +
      parseFloat(getComputedStyle(content).paddingBottom);
    setFullHeight(Math.min(most, Math.ceil((needed / window.innerHeight) * 100)));
  }, [phone, open, now, sheetRef]);
  // The button that started the trip is gone: whoever uses a keyboard or a screen reader goes on from here.
  useEffect(() => {
    // The browser only lets go of a hidden button on the next frame.
    const frame = window.requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body || !focused.getClientRects().length) {
        sheetRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [aside, sheetRef]);
  const liveArrival = useLiveArrivals(journey, now);
  const moments = journeyMoments(journey, (stop) => {
    const arrival = liveArrival(stop);
    return arrival ? Date.parse(arrival.arrivalAt) : null;
  });
  // The walk whose end the GPS saw them reach.
  const [arrived, setArrived] = useState<JourneyLeg | null>(null);
  const index = currentMoment(moments, now, arrived);
  const current = moments[index];
  const next = current && moments[index + 1];
  // Leaving and the walk it starts are one thing to do.
  const leavesNow = current && next?.leg === current.leg && current.step === "go";
  const doing = leavesNow ? { ...current, title: next.title } : current;
  const after = leavesNow ? moments[index + 2] : next;
  const waitingBoard = useWaitingBoard(current);
  // Past the planned arrival, whoever walks slower may still be on the last walk.
  const walkLeg = (current ?? moments.at(-1))?.leg;
  const over = !current && walkLeg === arrived;
  const walk = walkLeg?.mode === "walk" ? walkLeg : null;
  const { meters: walkRemaining, arrived: atWalkEnd, canFollow, follow } = useWalkRemaining(walk, origin?.name === CURRENT_LOCATION);
  if (walk && atWalkEnd && arrived !== walk) setArrived(walk);
  const stillWalking = !current && walkRemaining !== null && walkRemaining > WALK_ARRIVED_METERS;
  const boarding = [current, next].find((moment) => moment?.step === "board" && moment.until - now < BOARDING_ALERT_MS);
  const leaving = busToLeaveFor(journey, now);
  const boardLeg = leaving?.leg ?? boarding?.leg;
  const boardStop = boardLeg && watchedStop(boardLeg, "from");
  const alightStop = current?.step === "alight" ? watchedStop(current.leg, "to") : null;
  const ridingVehicle = alightStop && liveArrival(alightStop)?.vehicleId;
  // Past the planned arrival, it is still the last leg.
  const stageLeg = current?.leg ?? journey.legs[journey.legs.length - 1];
  const stageStep = current?.step ?? (stageLeg.mode === "bus" || stageLeg.mode === "metro" ? "alight" : "go");
  // On foot, the bus on the map is already the one they walk to.
  const rideLeg = journey.legs.slice(journey.legs.indexOf(stageLeg)).find(({ mode }) => mode === "bus" || mode === "metro");
  const stageStop = rideLeg ? watchedStop(rideLeg, stageStep === "alight" ? "to" : "from") : null;
  const stageVehicle = stageStop ? liveArrival(stageStop)?.vehicleId : undefined;
  const stageVehicleId = stageVehicle === undefined ? undefined : String(stageVehicle);
  useEffect(
    () => onStage({ leg: stageLeg, step: stageStep, vehicleId: stageVehicleId }),
    [onStage, stageLeg, stageStep, stageVehicleId],
  );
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

  const done = over ? "Você chegou." : "Pelo horário, você já chegou.";
  const headline = journeyHeadline(current ? moments.slice(index) : [], now);
  const tripLine = headline ? (
    <TripLine
      line={headline.line}
      text={headline.text}
      source={headline.live === undefined ? undefined : headline.live ? "realtime" : "scheduled"}
    />
  ) : (
    <TripLine text={stillWalking ? `Continue até ${walk?.to.name}` : done} />
  );

  if (phone && aside) {
    return (
      <button
        type="button"
        data-map-inset="guide"
        data-trip-bar
        onClick={() => onAside(false)}
        className="glass-panel-dense glass-interactive fixed inset-x-3 top-[calc(max(1rem,env(safe-area-inset-top))+4.25rem)] z-30 flex min-h-12 items-center justify-between gap-2 rounded-full px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tripLine}
        <span className="shrink-0 text-xs font-semibold underline underline-offset-2">
          Ver<span className="sr-only"> viagem</span>
        </span>
      </button>
    );
  }

  const times = (
    <p className={cn("font-semibold tabular-nums text-foreground/80", phone ? "truncate text-sm" : "text-xs")}>
      {departure && `${clockWithDay(departure, now)} → `}
      {clock(arrival)}
      {departure && ` · ${formatDurationMinutes(minutesBetween(Date.parse(departure), arrival))}`}
      {fare.formattedFare && ` · ${fare.formattedFare}`}
    </p>
  );
  const actionButton = "border border-foreground/18 bg-background/60";

  return (
    <>
      {phone && (
        <div
          data-map-inset="search"
          className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex justify-between"
        >
          <button
            type="button"
            onClick={onOtherRoutes}
            className="glass-bar glass-interactive pointer-events-auto flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Outras rotas
          </button>
          <button
            type="button"
            onClick={() => onAside(true)}
            aria-label="Buscar e ver o resto do app, sem encerrar a viagem"
            className="glass-bar glass-interactive pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Search className="h-5 w-5" aria-hidden />
          </button>
        </div>
      )}
      <section
        ref={sheetRef}
        aria-label="Guia da viagem"
        tabIndex={-1}
        data-map-inset={phone ? "sheet" : "guide"}
        style={phone ? sheetStyle : undefined}
        {...sheetHandlers}
        className={phone ? cn(JOURNEY_CARD, "z-30 text-sm focus:outline-none") : cn(className, "p-4 text-sm focus:outline-none")}
      >
        {phone ? (
          <SheetHandle collapsed={collapsed} onToggle={toggle} onKeyDown={handleKeyDown}>
            {collapsed ? tripLine : times}
          </SheetHandle>
        ) : (
          <div className="flex items-start justify-between gap-2">
            {times}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar rota"
              className={cn(BUTTON, "-mr-2 -mt-3 flex w-11 shrink-0 items-center justify-center px-0")}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}

        <div
          ref={contentRef}
          data-sheet-content={phone ? "" : undefined}
          inert={collapsed}
          className={cn(
            phone && "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3 pt-1",
            phone && currentSnap !== "full" && "touch-none",
          )}
        >
          {doing && !open && (
            <div aria-live="polite" aria-atomic="true" className="flex items-start gap-3">
              <MomentRow moment={doing} now={now} current leaves={leavesNow} board={waitingBoard} />
            </div>
          )}
          {!current && (
            <p role="status" className="text-base font-bold">
              {stillWalking ? `Continue até ${walk?.to.name}` : done}
            </p>
          )}
          {walk?.distanceMeters != null && (current || stillWalking) && (
            <WalkProgress
              slim
              meters={walkRemaining ?? walk.distanceMeters}
              total={walk.distanceMeters}
              remaining={walkRemaining !== null}
              className="mt-1"
            />
          )}
          {walk && current && canFollow && (
            <button type="button" onClick={follow} className={cn(BUTTON, actionButton, "mt-2 w-full")}>
              Ver quanto falta pelo GPS
            </button>
          )}
          {after && !open && (
            <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-foreground/80">
              <span className="font-semibold">Depois:</span>
              {after.step === "board" && after.leg.line && <LineChip line={after.leg.line} color={null} />}
              <span className="min-w-0 break-words tabular-nums">
                {after.step === "board"
                  ? `${after.leg.line ? "" : "metrô "}às ${clock(after.until)} · ${after.live ? "Ao vivo" : "Programado"}`
                  : after.title}
                {after.missed && " · você deve chegar depois dele"}
              </span>
            </p>
          )}

          {open && (
            <div
              id={stepsId}
              role="group"
              aria-label="Passos da viagem"
              tabIndex={0}
              className={cn(
                "mt-3 border-t border-foreground/10 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                !phone && "max-h-[38dvh] overflow-y-auto pr-3",
              )}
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

          <div className="mt-2 flex gap-2 md:mt-3">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? stepsId : undefined}
              onClick={() => {
                setOpen(!open);
                if (phone) snapTo(open ? "half" : "full");
              }}
              className={cn(BUTTON, actionButton, "flex flex-1 items-center justify-center gap-1.5")}
            >
              {open ? "Fechar passos" : "Ver passos"}
              <ChevronDown className={cn("h-4 w-4", open && "rotate-180")} aria-hidden />
            </button>
            {phone ? (
              <button type="button" onClick={onClose} className={cn(BUTTON, actionButton)}>
                Encerrar
              </button>
            ) : (
              <button type="button" onClick={onOtherRoutes} className={cn(BUTTON, actionButton)}>
                Outras rotas
              </button>
            )}
            <button
              type="button"
              onClick={() => void share()}
              aria-label="Compartilhar viagem"
              className={cn(BUTTON, actionButton, "flex w-11 shrink-0 items-center justify-center px-0")}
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

          {boardStop && (
            <BoardingAlerts
              key={boardStop.stopId}
              stopId={boardStop.stopId}
              stopName={boardLeg.from.name}
              arrivals={[{ routeId: Number(boardStop.routeId), line: boardLeg.line ?? "" }]}
              now={now}
              planned={leaving?.planned}
              inTrip
            />
          )}
        </div>
      </section>
    </>
  );
}
