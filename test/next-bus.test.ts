import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyRouteReason,
  firstBus,
  firstBusesToWatch,
  nearbyBusesState,
  rulesOutNearby,
  soonestBus,
  worthWaiting,
  type StopBoardResult,
} from "../lib/navigation/next-bus.ts";
import { HttpError, mayAskAgain } from "../lib/transport/http.ts";
import type { Arrival, ArrivalsResponse, JourneyLeg, JourneyOption } from "../lib/transport/journeys.ts";
import type { NearbyPlace } from "../lib/transport/nearby.ts";

const NOW = Date.parse("2026-12-31T09:52:00.000Z");
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const CALCULATED = at(0);
const place = (name: string, stopId?: number) => ({ name, lat: -15.79, lng: -47.88, stopId });

function leg(mode: JourneyLeg["mode"], from: number, to: number, extra: Partial<JourneyLeg> = {}): JourneyLeg {
  return { mode, from: place("Parada A", 10), to: place("Parada B", 20), departureAt: at(from), arrivalAt: at(to), source: "scheduled", path: [], ...extra };
}

/** Walk of 5 minutes, then the bus. */
function journey(id: string, busAt: number, arrival: number, extra: Partial<JourneyLeg> = {}): JourneyOption {
  return {
    id, departureAt: at(busAt - 5.5), arrivalAt: at(arrival), durationMinutes: arrival, transfers: 0, walkMeters: 360, baseFare: 5.5, tightConnection: false,
    legs: [
      leg("walk", busAt - 5.5, busAt - 0.5, { distanceMeters: 360 }),
      leg("bus", busAt, arrival, { line: id, routeId: 1, tripId: `9${busAt}`, startsAt: at(busAt - 20), ...extra }),
    ],
  };
}

function arrival(line: string, minutes: number, extra: Partial<Arrival> = {}): Arrival {
  return { line, routeId: 1, tripId: 900 + minutes, headsign: "Centro", source: "scheduled", arrivalAt: at(minutes), startsAt: at(minutes - 20), minutes, ...extra };
}

const answer = (arrivals: Arrival[], extra: Partial<ArrivalsResponse> = {}): ArrivalsResponse => ({
  arrivals, next: null, realtimeStatus: "available", notice: "", calculatedAt: CALCULATED, ...extra,
});

test("a route with a live bus: the soonest to pass comes first, at the time its GPS gives", () => {
  const later = journey("0.147", 12, 40);
  const sooner = journey("0.110", 8, 45, { source: "realtime" });
  assert.equal(soonestBus([later, sooner].map((option) => firstBus(option, NOW, CALCULATED)))?.leg.line, "0.110");

  const latest = answer([arrival("0.110", 10, { source: "realtime", observedAt: at(-1), startsAt: at(-12) })]);
  const bus = firstBus(sooner, NOW, CALCULATED, latest)!;
  assert.deepEqual([bus.source, bus.at, bus.walkMeters, bus.leaveBy, bus.inTime], ["realtime", NOW + 10 * 60_000, 360, NOW + 4.5 * 60_000, true]);
  // The GPS of that answer got old.
  assert.equal(firstBus(sooner, NOW + 5 * 60_000, CALCULATED, latest)!.source, "estimated");
  // Without any newer answer, what the search knew is live only while it is recent.
  assert.equal(firstBus(sooner, NOW, CALCULATED)!.source, "realtime");
  assert.equal(firstBus(sooner, NOW + 6 * 60_000, CALCULATED)!.source, "estimated");
});

test("a route with only the timetable is not live, and a bus out of reach is not offered", () => {
  const near = journey("0.110", 6, 30);
  const next = journey("0.147", 15, 50);
  const pick = (now: number) => soonestBus([near, next].map((option) => firstBus(option, now, CALCULATED)));
  assert.deepEqual([pick(NOW)?.leg.line, pick(NOW)?.source], ["0.110", "scheduled"]);
  // Two minutes later, the walk of 5 does not fit in the 4 that are left.
  assert.equal(pick(NOW + 2 * 60_000)?.leg.line, "0.147");
  assert.equal(pick(NOW + 20 * 60_000), null);
});

test("a late bus moves its journey, and comes last when it loses the next ride", () => {
  const late = (tripId: number, minutes: number, start: number) =>
    answer([arrival("x", minutes, { tripId, source: "realtime", observedAt: at(0), startsAt: at(start) })]);
  const direct = firstBus(journey("0.110", 8, 30), NOW, CALCULATED, late(98, 12, -12))!;
  assert.deepEqual([direct.option.departureAt, direct.option.arrivalAt, direct.option.durationMinutes], [at(6.5), at(34), 34]);
  assert.deepEqual([direct.option.legs[1].departureAt, direct.option.legs[1].source, direct.losesTransfer], [at(12), "realtime", false]);

  const base = journey("0.844", 8, 20);
  const transfer = { ...base, arrivalAt: at(50), legs: [...base.legs, leg("walk", 20, 22), leg("bus", 27, 50)] };
  const holds = firstBus(transfer, NOW, CALCULATED, late(98, 12, -12))!;
  assert.deepEqual([holds.losesTransfer, holds.option.arrivalAt, holds.option.legs[3].departureAt], [false, at(50), at(27)]);
  const loses = firstBus(transfer, NOW, CALCULATED, late(98, 15, -12))!;
  assert.equal(loses.losesTransfer, true);
  assert.equal(soonestBus([loses, firstBus(journey("0.147", 25, 60), NOW, CALCULATED)])?.leg.line, "0.147");
  assert.equal(soonestBus([loses])?.leg.line, "0.844");
});

test("the soonest bus says when a later one arrives well before it", () => {
  const buses = [journey("0.764", 8, 81), journey("373.2", 14, 64)].map((option) => firstBus(option, NOW, CALCULATED));
  assert.equal(worthWaiting(soonestBus(buses)!, buses)?.leg.line, "373.2");
  const close = [journey("0.764", 8, 60), journey("373.2", 14, 57)].map((option) => firstBus(option, NOW, CALCULATED));
  assert.equal(worthWaiting(soonestBus(close)!, close), null);
});

test("a scheduled bus its GPS says already passed is not offered, but no GPS proves nothing", () => {
  const option = journey("0.110", 8, 30);
  assert.equal(firstBus(option, NOW, CALCULATED, answer([]))!.inTime, false);
  assert.equal(firstBus(option, NOW, CALCULATED, answer([]))!.maybeGone, true);
  assert.equal(firstBus(option, NOW, CALCULATED, answer([], { realtimeStatus: "unavailable" }))!.inTime, true);
  assert.equal(firstBus(journey("0.110", 200, 230), NOW, CALCULATED, answer([]))!.inTime, true);
});

test("a live bus missing from the newer GPS answer is not offered", () => {
  const bus = firstBus(journey("0.110", 8, 30, { source: "realtime" }), NOW, CALCULATED, answer([]))!;
  assert.deepEqual([bus.inTime, bus.maybeGone], [false, true]);
});

test("a bus running 40 minutes late is late, not gone", () => {
  const late = arrival("0.110", 48, { tripId: 98, source: "realtime", observedAt: at(0), startsAt: at(-12) });
  const bus = firstBus(journey("0.110", 8, 30), NOW, CALCULATED, answer([late]))!;
  assert.deepEqual([bus.inTime, bus.maybeGone, bus.at], [true, false, NOW + 48 * 60_000]);
  // More than an hour away is the next lap of a loop.
  const lap = { ...late, arrivalAt: at(80) };
  assert.equal(firstBus(journey("0.110", 8, 30), NOW, CALCULATED, answer([lap]))!.inTime, false);
});

test("a time from old GPS is an estimate, neither live nor of the timetable", () => {
  const live = journey("0.110", 30, 50, { source: "realtime" });
  const sourceAt = (minutes: number, latest?: ArrivalsResponse) => firstBus(live, NOW + minutes * 60_000, CALCULATED, latest)!.source;
  // The search does not say how old its GPS was: it may have been almost expired already.
  assert.deepEqual([sourceAt(0), sourceAt(2), sourceAt(2, answer([], { realtimeStatus: "unavailable" }))], ["realtime", "estimated", "estimated"]);
  const own = arrival("0.110", 30, { source: "realtime", observedAt: at(-1), startsAt: at(10) });
  assert.deepEqual([sourceAt(3, answer([own])), sourceAt(5, answer([own]))], ["realtime", "estimated"]);
  assert.equal(firstBus(journey("0.110", 30, 50), NOW, CALCULATED)!.source, "scheduled");
});

test("buses already due do not take the place of the next ones, and are still followed for being late", () => {
  const options = [-40, -20, -10, 5, 15, 25, 35].map((minutes) => journey(`l${minutes}`, minutes, minutes + 20));
  assert.deepEqual(firstBusesToWatch(options, NOW).map(({ tripId }) => tripId), ["9-20", "9-10", "95", "915", "925"]);
});

test("an incomplete answer does not break the panel nor prove anything", () => {
  const broken = { realtimeStatus: "available", calculatedAt: CALCULATED } as ArrivalsResponse;
  const option = journey("0.110", 8, 30);
  assert.equal(firstBus(option, NOW, CALCULATED, broken)!.inTime, true);
  assert.equal(firstBus(option, NOW, CALCULATED, answer([arrival("0.110", 8, { arrivalAt: "?", startsAt: at(-12) })]))!.inTime, true);
  assert.equal(firstBus({ ...option, legs: [{ ...option.legs[1], departureAt: "?" }] }, NOW, CALCULATED), null);
  const late = arrival("0.110", 12, { source: "realtime", observedAt: at(0), startsAt: at(-12) });
  assert.doesNotThrow(() => firstBus({ ...option, arrivalAt: "?" }, NOW, CALCULATED, answer([late])));
  assert.equal(stateOf([{ stop: stop(1, 100), board: broken }]).kind, "no-bus");
});

test("the buses around are ruled out only by a complete search of the whole day from now", () => {
  const coverage = { state: "ready", indexed: 9, total: 9, failed: 0, stale: false };
  const whole = { emptyReason: "no_trip", hint: null, coverage };
  assert.equal(rulesOutNearby(whole, true), true);
  assert.equal(rulesOutNearby({ ...whole, emptyReason: "no_destination_stop" }, true), true);
  assert.equal(rulesOutNearby(whole, false), false);
  assert.equal(rulesOutNearby({ ...whole, hint: { departureAt: at(300) } }, true), false);
  assert.equal(rulesOutNearby({ ...whole, coverage: { ...coverage, state: "loading" } }, true), false);
  assert.equal(rulesOutNearby({ ...whole, coverage: { ...coverage, stale: true } }, true), false);
  for (const emptyReason of ["no_origin_stop", "schedule_unavailable", undefined]) assert.equal(rulesOutNearby({ ...whole, emptyReason }, true), false);
});

test("after a refusal for too many requests nothing is asked by itself for a while", () => {
  const refused = { error: new HttpError("", 429, null), errorUpdatedAt: NOW };
  assert.equal(mayAskAgain(refused, NOW + 60_000), false);
  assert.equal(mayAskAgain(refused, NOW + 6 * 60_000), true);
  assert.equal(mayAskAgain({ error: new HttpError("", 503, null), errorUpdatedAt: NOW }, NOW), true);
  assert.equal(mayAskAgain({ error: null, errorUpdatedAt: 0 }, NOW), true);
});

test("a journey that starts by metro or bike has no first bus, and few buses are followed", () => {
  const metro = { ...journey("x", 8, 30), legs: [leg("metro", 3, 9), leg("bus", 12, 30, { line: "x" })] };
  assert.equal(firstBus(metro, NOW, CALCULATED), null);
  const options = [30, 9, 20, 9, 14, 600].map((minutes) => journey(`l${minutes}`, minutes, minutes + 20));
  assert.deepEqual(firstBusesToWatch([metro, ...options], NOW).map(({ tripId }) => tripId), ["99", "914", "920"]);
});

test("an empty search says why only when the server knows", () => {
  assert.match(emptyRouteReason({ emptyReason: "no_origin_stop" }, false), /de onde você sai/);
  assert.match(emptyRouteReason({ emptyReason: "no_destination_stop" }, false), /destino/);
  assert.match(emptyRouteReason({ emptyReason: "no_trip", hint: null }, false), /nas próximas 24 horas/);
  assert.match(emptyRouteReason({ emptyReason: "schedule_unavailable", hint: null }, false), /incompletos/);
  assert.equal(emptyRouteReason({ hint: null }, false), "Não encontramos uma rota nas próximas 24 horas.");
  assert.equal(emptyRouteReason({ emptyReason: "new_reason", hint: { departureAt: at(300) } }, false), "Não encontramos uma rota nesse horário.");
  assert.equal(emptyRouteReason({ hint: null }, true), "Não encontramos uma rota que chegue até esse horário.");
});

const stop = (stopId: number, distanceMeters: number): NearbyPlace => ({ ...place(`Parada ${stopId}`), id: `stop:${stopId}`, kind: "bus", stopId, distanceMeters });
const places = (...found: NearbyPlace[]) => ({ data: { places: found } });
const stateOf = (results: StopBoardResult[]) => nearbyBusesState(places(...results.map((r) => r.stop)), results, NOW);

test("no route with buses near: each line once, soonest first, at the closest stop still in reach", () => {
  const same = { tripId: 1, startsAt: at(-30) };
  const state = stateOf([
    { stop: stop(2, 500), board: answer([arrival("0.110", 9, same), arrival("0.500", 5)]) },
    { stop: stop(1, 100), board: answer([arrival("0.110", 10, same), arrival("0.110", 40), arrival("0.300", 1), arrival("0.147", 7)]) },
  ]);
  assert.equal(state.kind, "buses");
  assert.deepEqual(
    state.kind === "buses" && state.buses.map((bus) => [bus.arrival.line, bus.stop.stopId, bus.arrival.minutes]),
    [["0.147", 1, 7], ["0.110", 1, 10]],
  );
  const tomorrow = stateOf([{ stop: stop(1, 100), board: answer([], { next: arrival("0.110", 600) }) }]);
  assert.equal(tomorrow.kind === "buses" && tomorrow.buses[0].arrival.minutes, 600);
});

test("no route and no bus: a stop without buses is not a failed answer", () => {
  assert.equal(stateOf([{ stop: stop(1, 100), board: answer([]) }]).kind, "no-bus");
  assert.equal(stateOf([{ stop: stop(1, 100), error: new HttpError("", 404, null) }]).kind, "no-bus");
  assert.equal(nearbyBusesState(places(), [], NOW).kind, "no-stop");
  assert.equal(nearbyBusesState({ error: new HttpError("", 400, null) }, [], NOW).kind, "no-stop");
});

test("a failing server is told as a failure, and waiting is not an answer", () => {
  const failure = new HttpError("", 503, null);
  assert.equal(nearbyBusesState({ error: failure }, [], NOW).kind, "failed");
  assert.equal(stateOf([{ stop: stop(1, 100), board: answer([]) }, { stop: stop(2, 200), error: failure }]).kind, "failed");
  assert.equal(stateOf([{ stop: stop(1, 100), board: answer([arrival("0.110", 9)]) }, { stop: stop(2, 200), error: failure }]).kind, "buses");
  assert.equal(nearbyBusesState({ data: { places: [], coverage: { state: "loading", indexed: 1, total: 9, failed: 0, stale: false } } }, [], NOW).kind, "failed");
  assert.equal(nearbyBusesState({}, [], NOW).kind, "loading");
  assert.equal(stateOf([{ stop: stop(1, 100) }]).kind, "loading");
});
