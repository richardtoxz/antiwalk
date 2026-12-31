import assert from "node:assert/strict";
import test from "node:test";
import { computeJourneyBadges } from "../app/components/journey/journey-metrics.ts";
import {
  INITIAL_TRANSIT_SELECTION_STATE,
  resolveEffectiveDirections,
  transitSelectionReducer,
  viewOf,
} from "../app/components/shell/useTransitSelection.ts";
import type { LinkTarget } from "../lib/navigation/share-link.ts";
import { getOptionTravelMinutes } from "../lib/navigation/journey-fare.ts";
import { busToLeaveFor, journeyMoments, journeyStopsToWatch, nextBusNote, otherLinesNote, ownArrival, watchedStop } from "../lib/navigation/journey-guide.ts";
import type { Arrival, JourneyLeg, JourneyOption } from "../lib/transport/journeys.ts";

const at = (time: string) => `2026-12-28T${time}:00.000-03:00`;
const ms = (time: string) => Date.parse(at(time));
const stop = (name: string, stopId: number) => ({ name, stopId, lat: -15.8, lng: -47.9 });

function leg(mode: JourneyLeg["mode"], from: string, to: string, departure: string, arrival: string, extra = {}): JourneyLeg {
  return {
    mode,
    from: stop(from, from.length),
    to: stop(to, to.length),
    departureAt: at(departure),
    arrivalAt: at(arrival),
    source: "scheduled",
    path: [[-47.9, -15.8]],
    ...extra,
  };
}

const journey: JourneyOption = {
  id: "a",
  departureAt: at("08:00"),
  arrivalAt: at("08:52"),
  durationMinutes: 72,
  transfers: 1,
  walkMeters: 500,
  baseFare: 5.5,
  tightConnection: false,
  legs: [
    leg("walk", "Casa", "Parada", "08:00", "08:05", { distanceMeters: 400 }),
    leg("bus", "Parada", "Terminal", "08:10", "08:30", { line: "0.110", routeId: 7, tripId: 42, headsign: "Asa Norte" }),
    leg("metro", "Terminal", "Estação Central", "08:35", "08:50", { headsign: "Central" }),
    leg("walk", "Estação Central", "Trabalho", "08:50", "08:52", { distanceMeters: 100 }),
  ],
};
const titleAt = (now: number, live?: Parameters<typeof journeyMoments>[1]) =>
  journeyMoments(journey, live).find((moment) => moment.until > now)?.title;

test("o guia diz o que fazer em cada momento da viagem", () => {
  assert.equal(titleAt(ms("07:50")), "Saia de Casa");
  assert.equal(titleAt(ms("08:01")), "Vá a pé até Parada");
  assert.equal(titleAt(ms("08:07")), "Espere a linha 0.110");
  assert.equal(titleAt(ms("08:12")), "Desça em Terminal");
  assert.equal(titleAt(ms("08:31")), "Espere o metrô");
  assert.equal(titleAt(ms("08:51")), "Vá a pé até Trabalho");
  assert.equal(titleAt(ms("08:52")), undefined);
});

test("um ônibus atrasado segura o guia no ponto e avisa da conexão perdida", () => {
  const late = ({ stopId, scheduledAt }: { stopId: number; scheduledAt: number }) =>
    stopId === "Parada".length ? scheduledAt + 8 * 60_000 : null;
  assert.equal(titleAt(ms("08:12"), late), "Espere a linha 0.110");
  const moments = journeyMoments(journey, late);
  assert.equal(moments[3].until, ms("08:38"));
  assert.deepEqual(moments.map((moment) => Boolean(moment.missed)), [false, false, false, false, true, false, false]);
  assert.equal(journeyMoments(journey).some((moment) => moment.missed), false);
});

test("só as paradas de ônibus próximas do horário são consultadas ao vivo", () => {
  assert.deepEqual(journeyStopsToWatch(journey, ms("06:00")), []);
  assert.deepEqual(
    journeyStopsToWatch(journey, ms("07:55")).map(({ routeId, tripId, stopId }) => [routeId, tripId, stopId]),
    [["7", "42", 6]],
  );
  assert.equal(journeyStopsToWatch(journey, ms("08:15")).length, 2);
  assert.deepEqual(journeyStopsToWatch(journey, ms("08:50")), []);
});

test("numa viagem longa, a parada de descida é acompanhada desde o embarque", () => {
  const long = { ...journey, legs: [leg("bus", "Parada", "Terminal", "08:10", "09:40", { line: "0.110", routeId: 7, tripId: 42 })] };
  assert.equal(journeyStopsToWatch(long, ms("08:05")).length, 1);
  assert.equal(journeyStopsToWatch(long, ms("08:12")).length, 2);
});

test("o aviso da hora de sair conta a caminhada até o primeiro ônibus", () => {
  // The bus passes at 08:10, 10 min after leaving home, plus 5 min to get ready.
  assert.deepEqual(busToLeaveFor(journey, ms("07:00"))?.planned, { tripId: 42, expectedAt: ms("08:10"), leadMinutes: 15 });
  assert.equal(busToLeaveFor(journey, ms("07:55")), null, "já é hora de sair");
  assert.equal(busToLeaveFor(journey, ms("07:00") - 24 * 60 * 60_000), null, "longe demais para o servidor");
  assert.equal(busToLeaveFor({ ...journey, legs: journey.legs.slice(2) }, ms("07:00")), null, "o metrô não tem aviso");
});

test("quem perde o ônibus sabe quando passa o próximo, ou que aquele é o último", () => {
  const bus = (nextDepartureAt?: string | null) =>
    nextBusNote(leg("bus", "Parada", "Central", "22:10", "22:40", { line: "0.110", nextDepartureAt }));
  assert.equal(bus(), null, "o servidor antigo não diz");
  assert.deepEqual(bus(at("22:35")), { last: false, text: "Se perder, o próximo da linha passa às 22:35." });
  assert.deepEqual(bus("2026-12-29T05:10:00.000-03:00"), {
    last: true, text: "Último ônibus da linha 0.110 por enquanto: o próximo só às 05:10 do dia seguinte.",
  });
  assert.equal(bus(null)?.last, true);
  assert.equal(nextBusNote(journey.legs[0]), null);
});

test("quem espera o ônibus sabe que outras linhas ainda vão passar", () => {
  const otherLines = [
    { line: "0.116", tripId: 1, departureAt: at("22:12") },
    { line: "107.1", tripId: 2, departureAt: at("22:20") },
  ];
  const bus = leg("bus", "Parada", "Central", "22:10", "22:40", { line: "0.110", otherLines });
  assert.equal(otherLinesNote(bus, 0), "Também servem: 0.116 às 22:12 · 107.1 às 22:20");
  assert.equal(otherLinesNote(bus, ms("22:15")), "Também serve: 107.1 às 22:20");
  assert.equal(otherLinesNote(bus, ms("22:30")), null);
  assert.equal(otherLinesNote(journey.legs[0], 0), null);
  const arrival = { line: "", routeId: 1, headsign: "", minutes: 0, source: "realtime" as const, observedAt: at("22:11") };
  const board = [{ ...arrival, tripId: 1, arrivalAt: at("22:21") }, { ...arrival, tripId: 9, arrivalAt: at("22:13") }];
  assert.equal(otherLinesNote(bus, ms("22:12"), board), "Também servem: 107.1 às 22:20 · 0.116 às 22:21 ao vivo");
});

test("o guia separa a espera do ônibus da hora de descer dele", () => {
  assert.deepEqual(
    journeyMoments(journey).map(({ step, leg }) => `${step} ${leg.mode}`),
    ["go walk", "go walk", "board bus", "alight bus", "board metro", "alight metro", "go walk"],
  );
});

test("a duração mostrada não conta a espera antes de sair", () => {
  assert.equal(getOptionTravelMinutes(journey), 52);
  const clock = { departureAt: "2026-12-28T08:00:10.000-03:00", arrivalAt: "2026-12-28T08:20:40.000-03:00" };
  assert.equal(getOptionTravelMinutes({ ...journey, ...clock }), 20, "a conta bate com os horários mostrados: 08:00 a 08:20");
  const later = { ...journey, id: "b", departureAt: at("08:40"), arrivalAt: at("09:10"), durationMinutes: 90 };
  const badges = computeJourneyBadges([journey, later]);
  assert.equal(badges.a[0].label, "Chega antes");
  assert.equal(computeJourneyBadges([later]).b[0].label, "Mais rápida");
  const sameMinute = { ...journey, id: "c", arrivalAt: "2026-12-28T08:51:20.000-03:00", transfers: 2 };
  assert.ok(computeJourneyBadges([journey, sameMinute]).c.length, "no mesmo minuto, vence quem chega antes");
});

test("a viagem aberta volta ao recarregar, também quando o link pede outra linha", () => {
  const hydrate = (target: LinkTarget) =>
    transitSelectionReducer(INITIAL_TRANSIT_SELECTION_STATE, {
      type: "HYDRATE_FROM_URL", target, openPlanner: false, ride: null, journey,
    });
  assert.equal(hydrate({}).journey, journey);
  assert.equal(hydrate({ line: "0.110" }).focusedLine, "0.110");
  assert.equal(hydrate({ line: "0.110" }).journey, journey);
  const other = hydrate({ line: "0.999" });
  assert.deepEqual([other.journey, other.focusedLine, other.guideAside], [journey, "0.999", true], "só encerrar ou seguir outra a apaga");
  const atStop = hydrate({ stop: { stopId: 5, name: "Quadra 5", lat: -15.8, lng: -47.9 } });
  assert.equal(atStop.selectedStopBoard?.stopId, 5);
  assert.equal(atStop.journey, journey, "ver uma parada no caminho não encerra a viagem");
});

test("o atalho do ícone planeja até o lugar salvo ou pede para salvar, sem perder a viagem aberta", () => {
  const home = { name: "Casa", lat: -15.8, lng: -47.9 };
  const hydrate = (goTo: typeof home | null) =>
    transitSelectionReducer(INITIAL_TRANSIT_SELECTION_STATE, {
      type: "HYDRATE_FROM_URL", target: {}, openPlanner: false, goTo, ride: null, journey,
    });
  const planning = hydrate(home);
  assert.deepEqual([planning.plannerOpen, planning.destination, planning.autoPlanKey, planning.journey], [true, home, 1, journey]);
  assert.deepEqual([hydrate(null).plannerOpen, hydrate(null).activeTab], [false, "saved"]);
});

test("numa linha circular, o ao vivo é do ônibus da viagem e não do que passa antes dele", () => {
  const live = (startsAt: string, arrivalAt: string, vehicleId: string): Arrival => ({
    line: "0.110", routeId: 1, tripId: 2, headsign: "", minutes: 0, source: "realtime", vehicleId, startsAt: at(startsAt), arrivalAt: at(arrivalAt),
  });
  const arrivals = [live("08:00", "08:09", "antes"), live("08:04", "08:15", "o dela"), live("08:08", "08:17", "depois")];
  const bus = leg("bus", "Parada", "Central", "08:10", "08:30", { line: "0.110", routeId: 1, tripId: 2, startsAt: at("08:04") });
  const own = (ride: JourneyLeg) => ownArrival(arrivals, watchedStop(ride, "from")!)?.vehicleId;
  assert.equal(own(bus), "o dela");
  assert.equal(own({ ...bus, startsAt: at("08:12") }), undefined, "sem GPS do ônibus dela, vale o horário");
  assert.equal(own({ ...bus, startsAt: undefined }), "antes", "viagem guardada antes de o servidor dizer");
});

test("a linha aberta por uma parada mostra o sentido em que se embarca nela", () => {
  const direction = (directionId: number, stopIds: number[]) => ({
    directionId, tripId: directionId + 10, tripDetails: { stops: stopIds.map((stopId) => ({ stopId })) },
  });
  const details = {
    "0.808": { trips: [{ tripId: 10, directionId: 0 }, { tripId: 11, directionId: 1 }], directions: [direction(0, [1, 2, 5, 3]), direction(1, [3, 5, 4, 1])] },
  } as never;
  const open = (stopId: number, tripId?: number) =>
    transitSelectionReducer(INITIAL_TRANSIT_SELECTION_STATE, {
      type: "SELECT_RESULT", result: { id: "", type: "line", title: "", subtitle: "", shortName: "0.808" }, boarding: { stopId, tripId },
    });
  const shown = (state: ReturnType<typeof open>) =>
    resolveEffectiveDirections(state.selectedLines, state.lineDirections, details, state.boardings)["0.808"];
  assert.equal(shown(open(4)), 1);
  assert.equal(shown(open(2)), 0);
  assert.equal(shown(open(3)), 1, "no terminal, embarca-se no que sai dele");
  assert.equal(shown(open(5, 11)), 1, "a parada é dos dois sentidos, mas a chegada tocada é de um");
  const turned = transitSelectionReducer(open(4), { type: "CHANGE_LINE_DIRECTION", line: "0.808", directionId: 0 });
  assert.equal(shown(turned), 0, "quem troca o sentido manda");
});

test("Voltar desfaz a tela e nunca encerra a viagem em andamento", () => {
  const home = INITIAL_TRANSIT_SELECTION_STATE;
  const planner = transitSelectionReducer(home, { type: "SET_PLANNER_OPEN", open: true });
  const riding = transitSelectionReducer(planner, { type: "SELECT_JOURNEY", option: journey });
  const back = transitSelectionReducer(riding, { type: "RESTORE_VIEW", view: viewOf(planner) });
  assert.equal(back.plannerOpen, true);
  assert.equal(back.journey, journey);
  assert.deepEqual(back.selectedLines, riding.selectedLines, "as linhas da viagem continuam no mapa");
  assert.notEqual(back.restores, riding.restores);

  const line = transitSelectionReducer(home, {
    type: "SELECT_RESULT", result: { id: "", type: "line", title: "", subtitle: "", shortName: "0.110" },
  });
  assert.deepEqual(transitSelectionReducer(line, { type: "RESTORE_VIEW", view: viewOf(home) }).selectedLines, []);
});
