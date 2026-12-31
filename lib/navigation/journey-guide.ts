// What to do now and next on a chosen journey, by the clock and by the GPS of the buses it uses.
import { CURRENT_LOCATION, localTime, timeWithDay, type Arrival, type JourneyLeg, type JourneyOption } from "../transport/journeys.ts";
import { upcomingArrivals } from "../transport/stop-board.ts";
import { formatDistanceMeters, formatDurationMinutes, getOptionDepartureAt } from "./journey-fare.ts";

export interface JourneyMoment {
  mode: JourneyLeg["mode"];
  /** What it asks for: moving on foot or by bike, waiting for a ride, or getting off it. */
  step: "go" | "board" | "alight";
  /** The leg of the journey it belongs to. */
  leg: JourneyLeg;
  title: string;
  detail: string;
  /** When this moment ends, in milliseconds. */
  until: number;
  /** True when a bus with recent GPS says so. */
  live: boolean;
  /** The passenger gets here after this ride has left. */
  missed?: boolean;
}

export interface WatchedStop {
  routeId: string;
  tripId: string;
  stopId: number;
  scheduledAt: number;
  startsAt?: string;
}

/** When the GPS says a trip gets to a stop, or null when only the timetable says it. */
export type LiveTime = (stop: WatchedStop) => number | null;

const STORAGE_KEY = "antiwalk-active-journey";
const KEEP_AFTER_ARRIVAL_MS = 30 * 60_000;
const WATCH_BEFORE_MS = 30 * 60_000;
const WATCH_AFTER_MS = 15 * 60_000;

export function watchedStop(leg: JourneyLeg, end: "from" | "to"): WatchedStop | null {
  const stopId = Number(leg[end].stopId);
  if (leg.mode !== "bus" || leg.routeId == null || leg.tripId == null || !Number.isSafeInteger(stopId) || stopId <= 0) return null;
  const at = end === "from" ? leg.departureAt : leg.arrivalAt;
  return { routeId: String(leg.routeId), tripId: String(leg.tripId), stopId, scheduledAt: Date.parse(at), startsAt: leg.startsAt };
}

const SAME_BUS_MS = 30 * 60_000;
const SAME_START_MS = 60_000;

/** The journey's own bus among the arrivals of its trip. */
export function sameBus(arrivals: readonly Arrival[], { scheduledAt, startsAt }: WatchedStop, within = SAME_BUS_MS): Arrival | undefined {
  const offSchedule = (arrival: Arrival) => Math.abs(Date.parse(arrival.arrivalAt) - scheduledAt);
  return arrivals
    .filter(
      (arrival) =>
        offSchedule(arrival) < within &&
        // Journeys kept on the device from before the server said it do not have it.
        (!startsAt || Math.abs(Date.parse(arrival.startsAt ?? "") - Date.parse(startsAt)) < SAME_START_MS),
    )
    .sort((a, b) => offSchedule(a) - offSchedule(b))[0];
}

/** The live arrival of the journey's own bus among those of its trip, or undefined without recent GPS. */
export const ownArrival = (arrivals: readonly Arrival[], stop: WatchedStop) =>
  sameBus(arrivals.filter(({ source }) => source === "realtime"), stop);

// The server takes an alert for a planned bus up to a day ahead, at most this long before it passes.
const PLANNED_ALERT_MS = 24 * 60 * 60_000;
const MAX_LEAD_MINUTES = 60;
const GET_READY_MINUTES = 5;

/** The first bus of a journey not started yet, with the time to warn the passenger to leave. */
export function busToLeaveFor(option: JourneyOption, now: number) {
  const leg = option.legs.find(({ mode }) => mode === "bus" || mode === "metro");
  const stop = leg && watchedStop(leg, "from");
  const departure = getOptionDepartureAt(option);
  if (!stop || !departure) return null;
  const walk = Math.ceil((stop.scheduledAt - Date.parse(departure)) / 60_000);
  const leadMinutes = Math.min(MAX_LEAD_MINUTES, Math.max(0, walk) + GET_READY_MINUTES);
  const warnIn = stop.scheduledAt - leadMinutes * 60_000 - now;
  if (warnIn <= 0 || stop.scheduledAt - now > PLANNED_ALERT_MS) return null;
  return { leg, stop, planned: { tripId: Number(stop.tripId), expectedAt: stop.scheduledAt, leadMinutes } };
}

const LAST_BUS_GAP_MS = 3 * 60 * 60_000;

/** What happens to whoever misses the bus of a leg, or null when the server did not say. */
export function nextBusNote(leg: JourneyLeg): { last: boolean; text: string } | null {
  if (leg.mode !== "bus" || leg.nextDepartureAt === undefined) return null;
  if (leg.nextDepartureAt === null) return { last: true, text: `Último ônibus da linha ${leg.line} nas próximas 24 horas.` };
  const time = localTime(leg.nextDepartureAt);
  const day = timeWithDay(leg.nextDepartureAt, Date.parse(leg.departureAt)).startsWith("às") ? "" : " do dia seguinte";
  return Date.parse(leg.nextDepartureAt) - Date.parse(leg.departureAt) > LAST_BUS_GAP_MS
    ? { last: true, text: `Último ônibus da linha ${leg.line} por enquanto: o próximo só às ${time}${day}.` }
    : { last: false, text: `Se perder, o próximo da linha passa às ${time}.` };
}

/**
 * The other lines still to pass that whoever waits for the bus of a leg can take instead,
 * at the time the live board of the stop gives them when it does.
 */
export function otherLinesNote({ otherLines = [] }: JourneyLeg, now: number, board: readonly Arrival[] = []): string | null {
  const live = upcomingArrivals(board, now).filter((arrival) => arrival.source === "realtime");
  const coming = otherLines
    .map(({ line, tripId, departureAt }) => {
      const arrival = live.find((bus) => bus.tripId === tripId);
      return { line, live: Boolean(arrival), at: arrival?.arrivalAt ?? departureAt };
    })
    .filter(({ at }) => Date.parse(at) >= now)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (!coming.length) return null;
  return `${coming.length === 1 ? "Também serve" : "Também servem"}: ${coming
    .map(({ line, at, live }) => `${line} às ${localTime(at)}${live ? " ao vivo" : ""}`)
    .join(" · ")}`;
}

/** Bus stops of the journey whose live times matter around now. */
export function journeyStopsToWatch(option: JourneyOption, now: number): WatchedStop[] {
  return option.legs.flatMap((leg) => {
    // On a long ride, the stop to get off matters from the start.
    const before = Date.parse(leg.departureAt) <= now ? Infinity : WATCH_BEFORE_MS;
    return [watchedStop(leg, "from"), watchedStop(leg, "to")].filter(
      (stop): stop is WatchedStop =>
        stop !== null && stop.scheduledAt > now - WATCH_AFTER_MS && stop.scheduledAt < now + before,
    );
  });
}

export function journeyMoments(option: JourneyOption, liveTime: LiveTime = () => null): JourneyMoment[] {
  const moments: JourneyMoment[] = [];
  const first = option.legs[0];
  const departure = getOptionDepartureAt(option);
  if (first && departure && (first.mode === "walk" || first.mode === "bike")) {
    moments.push({
      mode: first.mode,
      step: "go",
      leg: first,
      title: `Saia de ${first.from.name === CURRENT_LOCATION ? "onde você está" : first.from.name}`,
      detail: "",
      until: Date.parse(departure),
      live: false,
    });
  }

  let late = 0;
  let ready = -Infinity;
  for (const leg of option.legs) {
    const arrival = Date.parse(leg.arrivalAt);
    if (leg.mode === "walk" || leg.mode === "bike") {
      ready = arrival + late;
      moments.push({
        mode: leg.mode,
        step: "go",
        leg,
        title: `${leg.mode === "bike" ? "Pedale" : "Vá a pé"} até ${leg.to.name}`,
        detail: leg.distanceMeters ? formatDistanceMeters(leg.distanceMeters) : "",
        until: ready,
        live: false,
      });
      continue;
    }

    const live = (end: "from" | "to") => {
      const stop = watchedStop(leg, end);
      return stop && liveTime(stop);
    };
    const vehicle = leg.mode === "metro" ? "metrô" : `linha ${leg.line ?? ""}`.trim();
    const board = live("from");
    const boardAt = board ?? Date.parse(leg.departureAt);
    moments.push({
      mode: leg.mode,
      step: "board",
      leg,
      title: `Espere ${leg.mode === "metro" ? "o" : "a"} ${vehicle}`,
      detail: [leg.from.name, leg.headsign && `sentido ${leg.headsign}`].filter(Boolean).join(" · "),
      until: boardAt,
      live: board !== null,
      missed: ready > boardAt,
    });
    // A bus that left late stays late until its GPS says otherwise.
    late = boardAt - Date.parse(leg.departureAt);
    const alight = live("to");
    ready = alight ?? arrival + late;
    late = ready - arrival;
    moments.push({
      mode: leg.mode,
      step: "alight",
      leg,
      title: `Desça em ${leg.to.name}`,
      detail: `${vehicle[0].toUpperCase()}${vehicle.slice(1)}`,
      until: ready,
      live: alight !== null,
    });
  }
  return moments;
}

/**
 * What the passenger does now: by the clock, or right after the walk whose end their GPS says they reached.
 * -1 when nothing is left.
 */
export function currentMoment(moments: readonly JourneyMoment[], now: number, arrived: JourneyLeg | null): number {
  const walked = arrived ? moments.findLastIndex(({ leg }) => leg === arrived) : -1;
  return moments.findIndex(({ until }, index) => index > walked && until > now);
}

/** The journey in one line: the next bus to catch or stop to get off at and in how long, or the walk that is left. */
export function journeyHeadline(moments: readonly JourneyMoment[], now: number): { line?: string; text: string; live?: boolean } | null {
  const ahead = moments.filter(({ until }) => until > now);
  const next = ahead.find(({ step }) => step !== "go") ?? ahead[0];
  if (!next) return null;
  if (next.step === "go") return { text: next.title };
  const wait = formatDurationMinutes(Math.ceil((next.until - now) / 60_000));
  const text = next.step === "board" ? `passa em ${wait}` : `desça em ${wait}`;
  return next.mode === "metro" ? { text: `Metrô: ${text}`, live: next.live } : { line: next.leg.line, text, live: next.live };
}

function isJourney(value: unknown): value is JourneyOption {
  const legs = (value as JourneyOption | null)?.legs;
  return (
    Array.isArray(legs) &&
    legs.length > 0 &&
    legs.every(
      (leg) =>
        Array.isArray(leg?.path) &&
        typeof leg.from?.name === "string" &&
        typeof leg.to?.name === "string" &&
        Number.isFinite(Date.parse(leg.departureAt)) &&
        Number.isFinite(Date.parse(leg.arrivalAt)),
    )
  );
}

/** Keeps the chosen journey on this device, because phones close pages in the background. */
export function saveActiveJourney(option: JourneyOption | null) {
  try {
    if (option) localStorage.setItem(STORAGE_KEY, JSON.stringify(option));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage the journey just does not survive a reload.
  }
}

export function readActiveJourney(now = Date.now()): JourneyOption | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return isJourney(saved) && Date.parse(saved.arrivalAt) + KEEP_AFTER_ARRIVAL_MS > now ? saved : null;
  } catch {
    return null;
  }
}
