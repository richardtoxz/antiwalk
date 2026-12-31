// The bus to show first: the soonest to pass near the passenger, among those they can still reach on foot.
import { HttpError } from "../transport/http.ts";
import type { Arrival, ArrivalsResponse, JourneyLeg, JourneyOption, JourneyResponse } from "../transport/journeys.ts";
import type { NearbyPlace, NearbyPlacesResponse } from "../transport/nearby.ts";
import { EXPIRED_POSITION_MS } from "../transport/quality.ts";
import { upcomingArrivals } from "../transport/stop-board.ts";
import { sameBus, watchedStop, type WatchedStop } from "./journey-guide.ts";

const BOARD_MS = 30_000;
// As the server estimates a walk it did not measure.
const STREET_FACTOR = 1.3;
const WALK_METERS_PER_MS = 1.2 / 1000;
const MAX_WATCHED_AHEAD = 3;
const WATCH_AHEAD_MS = 90 * 60_000;
const WATCH_LATE_MS = 30 * 60_000;
// Later than this, the bus at the stop is more likely on the next lap of its loop.
const MAX_DELAY_MS = 60 * 60_000;
// The search does not say how old its GPS was, only that it was still valid.
const SEARCH_LIVE_MS = 60_000;
// How far ahead the arrivals of a trip go.
const ARRIVALS_AHEAD_MS = 2 * 60 * 60_000;

export interface FirstBus {
  /** The journey with its times moved to when this bus really passes. */
  option: JourneyOption;
  leg: JourneyLeg;
  /** When it passes, in milliseconds. */
  at: number;
  /** Recent GPS, GPS that got old, or the timetable. */
  source: JourneyLeg["source"];
  walkMeters: number;
  /** The last moment to leave and still board it. */
  leaveBy: number;
  /** Whoever leaves now still gets there on foot. */
  inTime: boolean;
  /** A newer answer with GPS no longer has it coming to the stop: it passed early, or its signal was lost. */
  maybeGone: boolean;
  /** It is so late that the next ride of the journey leaves without them. */
  losesTransfer: boolean;
}

/** The bus a journey starts with, or nothing when it starts with a metro or a bike. */
function startingBus(option: JourneyOption): { leg: JourneyLeg; walks: JourneyLeg[] } | null {
  const index = option.legs.findIndex(({ mode }) => mode !== "walk");
  const leg = option.legs[index];
  return leg?.mode === "bus" ? { leg, walks: option.legs.slice(0, index) } : null;
}

/** Moves what the first bus carries with it: the walk before, its ride and the walk after, up to the next ride. */
function moveStart(option: JourneyOption, bus: JourneyLeg, at: number, source: JourneyLeg["source"]): Pick<FirstBus, "option" | "losesTransfer"> {
  const delay = at - Date.parse(bus.departureAt);
  if (!delay && bus.source === source) return { option, losesTransfer: false };
  const move = (time: string) => {
    const moved = Date.parse(time) + delay;
    return Number.isFinite(moved) ? new Date(moved).toISOString() : time;
  };
  const busIndex = option.legs.indexOf(bus);
  const nextRide = option.legs.findIndex(({ mode }, index) => index > busIndex && mode !== "walk");
  const legs = option.legs.map((leg, index) =>
    nextRide >= 0 && index >= nextRide
      ? leg
      : { ...leg, ...(leg === bus && { source }), departureAt: move(leg.departureAt), arrivalAt: move(leg.arrivalAt) } as JourneyLeg,
  );
  const moved = { ...option, departureAt: option.departureAt && move(option.departureAt), legs };
  return nextRide < 0
    ? { option: { ...moved, arrivalAt: move(option.arrivalAt), durationMinutes: option.durationMinutes + Math.round(delay / 60_000) }, losesTransfer: false }
    : { option: moved, losesTransfer: Date.parse(legs[nextRide - 1].arrivalAt) > Date.parse(legs[nextRide].departureAt) };
}

/** The first bus of a journey, at the time its latest arrivals give when they are known. */
export function firstBus(option: JourneyOption, now: number, calculatedAt: string, latest?: ArrivalsResponse): FirstBus | null {
  const start = startingBus(option);
  if (!start) return null;
  const { leg, walks } = start;
  let at = Date.parse(leg.departureAt);
  if (!Number.isFinite(at)) return null;
  const known = (gps: boolean, recent: boolean) => (!gps ? "scheduled" : recent ? "realtime" : "estimated");
  let source: JourneyLeg["source"] = known(leg.source === "realtime", now - Date.parse(calculatedAt) <= SEARCH_LIVE_MS);
  let maybeGone = false;
  const stop = watchedStop(leg, "from");
  // Without GPS, the answer knows less than the search did.
  if (stop && latest?.arrivals && latest.realtimeStatus === "available") {
    const own = sameBus(latest.arrivals, stop, MAX_DELAY_MS);
    if (own) {
      at = Date.parse(own.arrivalAt);
      source = known(own.source === "realtime", now - Date.parse(own.observedAt ?? "") <= EXPIRED_POSITION_MS);
    } else if (latest.arrivals.every(({ arrivalAt, startsAt }) => startsAt && Number.isFinite(Date.parse(arrivalAt)))) {
      // The server drops a bus from the stop once its GPS is past it.
      const asked = Date.parse(latest.calculatedAt);
      maybeGone = at > asked && at < asked + ARRIVALS_AHEAD_MS;
    }
  }
  const walkMs = walks.reduce((sum, walk) => sum + Date.parse(walk.arrivalAt) - Date.parse(walk.departureAt), 0);
  return {
    ...moveStart(option, leg, at, source),
    leg,
    at,
    source,
    walkMeters: walks.reduce((sum, walk) => sum + (walk.distanceMeters ?? 0), 0),
    leaveBy: at - walkMs - BOARD_MS,
    maybeGone,
    inTime: !maybeGone && now + walkMs <= at,
  };
}

/** The soonest bus to pass that can still be reached, leaving for last those too late for the next ride. */
export function soonestBus(buses: readonly (FirstBus | null)[]): FirstBus | null {
  return buses
    .filter((bus): bus is FirstBus => bus !== null && bus.inTime)
    .sort((a, b) => Number(a.losesTransfer) - Number(b.losesTransfer) || a.at - b.at || Date.parse(a.option.arrivalAt) - Date.parse(b.option.arrivalAt))[0] ?? null;
}

const WORTH_WAITING_MS = 5 * 60_000;

/** A bus that passes later and still gets there well before the soonest one, or nothing. */
export function worthWaiting(soonest: FirstBus, buses: readonly (FirstBus | null)[]): FirstBus | null {
  const arrival = (bus: FirstBus) => Date.parse(bus.option.arrivalAt);
  const quickest = buses
    .filter((bus): bus is FirstBus => bus !== null && bus.inTime && !bus.losesTransfer)
    .sort((a, b) => arrival(a) - arrival(b))[0];
  return quickest && arrival(soonest) - arrival(quickest) >= WORTH_WAITING_MS ? quickest : null;
}

/** The first buses worth following live, each for one request a minute: the next ones, and those that may be late. */
export function firstBusesToWatch(options: readonly JourneyOption[], now: number): WatchedStop[] {
  const stops = options.flatMap((option) => {
    const leg = startingBus(option)?.leg;
    const stop = leg && watchedStop(leg, "from");
    return stop && stop.scheduledAt > now - WATCH_LATE_MS && stop.scheduledAt < now + WATCH_AHEAD_MS ? [stop] : [];
  });
  const unique = new Map(stops.map((stop) => [`${stop.tripId}:${stop.stopId}`, stop]));
  const watched = [...unique.values()].sort((a, b) => a.scheduledAt - b.scheduledAt);
  const due = watched.filter(({ scheduledAt }) => scheduledAt < now).length;
  return watched.slice(0, due + MAX_WATCHED_AHEAD);
}

/** Why a search came back empty, without guessing what the server did not say. */
export function emptyRouteReason({ emptyReason, hint }: Pick<JourneyResponse, "emptyReason" | "hint">, arriving: boolean): string {
  const when = arriving ? "que chegue até esse horário" : hint === undefined || hint?.departureAt ? "nesse horário" : "nas próximas 24 horas";
  switch (emptyReason) {
    case "no_origin_stop":
      return "Não há parada nem estação que dê para alcançar a pé do lugar de onde você sai. Escolha outro ponto de partida.";
    case "no_destination_stop":
      return "Não há parada nem estação perto do seu destino. Escolha um ponto próximo dele, numa rua mais movimentada.";
    case "no_trip":
      return `Há paradas perto dos dois lugares, mas não encontramos ônibus ou metrô que ligue um ao outro ${when}.`;
    case "schedule_unavailable":
      return "Os horários de ônibus estão incompletos agora, então pode haver rota que não aparece aqui. Tente de novo em alguns minutos.";
    default:
      return `Não encontramos uma rota ${when}.`;
  }
}

/** True when the search proves the buses passing now do not get to the destination: complete, from now, for the whole day. */
export function rulesOutNearby(
  { emptyReason, hint, coverage }: Pick<JourneyResponse, "emptyReason" | "hint" | "coverage">,
  leavingNow: boolean,
): boolean {
  return (
    leavingNow &&
    hint === null &&
    coverage.state === "ready" &&
    !coverage.stale &&
    (emptyReason === "no_trip" || emptyReason === "no_destination_stop")
  );
}

export interface StopBoardResult {
  stop: NearbyPlace;
  board?: ArrivalsResponse;
  error?: unknown;
}

export interface PassingBus {
  stop: NearbyPlace;
  arrival: Arrival;
}

/** The next bus of each line and direction around a point, soonest first, each at the closest stop where it can be reached. */
export function passingBuses(results: readonly StopBoardResult[], now: number, limit = 6): PassingBus[] {
  const buses = results.flatMap(({ stop, board }) => {
    if (!board) return [];
    const coming = upcomingArrivals(board.arrivals ?? [], now);
    const walkMs = (stop.distanceMeters * STREET_FACTOR) / WALK_METERS_PER_MS;
    return (coming.length ? coming : upcomingArrivals(board.next ? [board.next] : [], now))
      .filter(({ arrivalAt }) => now + walkMs <= Date.parse(arrivalAt))
      .map((arrival) => ({ stop, arrival }));
  });
  const firstOf = (list: PassingBus[], key: (bus: PassingBus) => string) => {
    const seen = new Set<string>();
    return list.filter((bus) => !seen.has(key(bus)) && seen.add(key(bus)));
  };
  const closest = firstOf(
    buses.sort((a, b) => a.stop.distanceMeters - b.stop.distanceMeters),
    ({ arrival }) => `${arrival.tripId}:${arrival.startsAt ?? arrival.arrivalAt}`,
  );
  return firstOf(
    closest.sort((a, b) => Date.parse(a.arrival.arrivalAt) - Date.parse(b.arrival.arrivalAt)),
    ({ arrival }) => `${arrival.line}:${arrival.headsign}`,
  ).slice(0, limit);
}

export type NearbyBusesState = { kind: "loading" | "failed" | "no-stop" | "no-bus" } | { kind: "buses"; buses: PassingBus[] };

/** What can be said of the buses around a point: a stop that failed to answer is not a stop without buses. */
export function nearbyBusesState(
  places: { data?: NearbyPlacesResponse; error?: unknown },
  results: readonly StopBoardResult[],
  now: number,
): NearbyBusesState {
  // The server refuses only a point outside its area.
  if (places.error) return { kind: places.error instanceof HttpError && places.error.status === 400 ? "no-stop" : "failed" };
  if (!places.data) return { kind: "loading" };
  if (!results.length) {
    const { coverage } = places.data;
    return { kind: coverage && coverage.state !== "ready" ? "failed" : "no-stop" };
  }
  if (results.some(({ board, error }) => !board && !error)) return { kind: "loading" };
  const buses = passingBuses(results, now);
  if (buses.length) return { kind: "buses", buses };
  // 404 is how a stop with no timetable answers.
  const failed = results.some(({ board, error }) => !board && !(error instanceof HttpError && error.status === 404));
  return { kind: failed ? "failed" : "no-bus" };
}
