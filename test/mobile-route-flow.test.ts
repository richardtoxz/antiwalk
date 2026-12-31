import assert from "node:assert/strict";
import test from "node:test";
import { JOURNEY_SHEET, dragMovesSheet, getSnapPointFromHeight, getVelocitySnapPoint, restingPoints } from "../app/components/sheet/useDraggableSheet.ts";
import {
  INITIAL_TRANSIT_SELECTION_STATE,
  linkToOpen,
  selectionOnMap,
  transitSelectionReducer,
  viewOf,
  type TransitSelectionAction,
  type TransitSelectionState,
} from "../app/components/shell/useTransitSelection.ts";
import { lineSelection } from "../lib/navigation/favorites.ts";
import { currentMoment, journeyHeadline, type JourneyMoment } from "../lib/navigation/journey-guide.ts";
import type { LinkTarget } from "../lib/navigation/share-link.ts";
import type { JourneyLeg, JourneyOption } from "../lib/transport/journeys.ts";

const HOME = { name: "Casa", lat: -15.79, lng: -47.88 };
const UCB = { name: "UCB", lat: -15.86, lng: -48.03 };
const leg = {
  mode: "bus",
  line: "0.809",
  from: { name: "A", stopId: 1, lat: -15.8, lng: -47.9 },
  to: { name: "B", stopId: 2, lat: -15.8, lng: -47.9 },
  departureAt: "2026-12-28T11:00:00.000Z",
  arrivalAt: "2026-12-28T11:30:00.000Z",
  source: "scheduled",
  path: [[-47.9, -15.8]],
} as JourneyLeg;
const option = { id: "a", legs: [leg] } as JourneyOption;

const run = (actions: TransitSelectionAction[], state: TransitSelectionState = INITIAL_TRANSIT_SELECTION_STATE) =>
  actions.reduce(transitSelectionReducer, state);

test("the search starts by itself as soon as both ends are known", () => {
  const open = run([{ type: "SET_PLANNER_OPEN", open: true }]);
  assert.equal(open.plannerView, "form");

  const half = run([{ type: "SET_ORIGIN", place: HOME }], open);
  assert.deepEqual([half.autoPlanKey, half.plannerView], [0, "form"]);

  const both = run([{ type: "SET_DESTINATION", place: UCB }], half);
  assert.deepEqual([both.autoPlanKey, both.plannerView], [1, "results"]);

  // Clearing a field to type another place is not a search.
  const cleared = run([{ type: "SET_PLANNER_OPEN", open: true, view: "form" }, { type: "SET_DESTINATION", place: null }], both);
  assert.deepEqual([cleared.autoPlanKey, cleared.plannerView], [1, "form"]);

  const picked = run([{ type: "START_PICKING", target: "destination" }, { type: "COMPLETE_PICKING", place: UCB }], cleared);
  assert.deepEqual([picked.autoPlanKey, picked.plannerView, picked.plannerOpen], [1, "form", true]);
});

test("changing a search already made waits for the button, however many things change", () => {
  const made = run([
    { type: "SET_PLANNER_OPEN", open: true },
    { type: "SET_ORIGIN", place: HOME },
    { type: "SET_DESTINATION", place: UCB },
    { type: "SET_PLANNER_OPEN", open: true, view: "form" },
  ]);
  const WORK = { name: "Trabalho", lat: -15.7, lng: -47.9 };
  // Swapped, then both places changed one by one.
  const edited = run(
    [
      { type: "SET_DESTINATION", place: null },
      { type: "SET_ORIGIN", place: UCB },
      { type: "SET_DESTINATION", place: HOME },
      { type: "SET_ORIGIN", place: null },
      { type: "SET_ORIGIN", place: WORK },
      { type: "SET_DESTINATION", place: UCB },
    ],
    made,
  );
  assert.deepEqual([edited.autoPlanKey, edited.plannerView], [1, "form"]);
  const asked = run([{ type: "PLAN" }], edited);
  assert.deepEqual([asked.autoPlanKey, asked.plannerView], [2, "results"]);

  // Opened again with both places still there, it is still a change. With one missing, it is a new search.
  const reopened = run([{ type: "SET_PLANNER_OPEN", open: false }, { type: "SET_PLANNER_OPEN", open: true, view: "form" }], asked);
  assert.equal(run([{ type: "SET_DESTINATION", place: HOME }], reopened).autoPlanKey, 2);
  const blank = run([{ type: "SET_DESTINATION", place: null }, { type: "SET_PLANNER_OPEN", open: false }, { type: "SET_PLANNER_OPEN", open: true, view: "form" }], asked);
  assert.equal(run([{ type: "SET_DESTINATION", place: HOME }], blank).autoPlanKey, 3);
});

test("a destination from the search bar goes to the routes, and a saved place outside the planner does not", () => {
  const to = run([{ type: "OPEN_PLANNER_TO", destination: UCB }]);
  assert.deepEqual([to.plannerOpen, to.plannerView, to.autoPlanKey], [true, "results", 1]);
  // The current location arrives after it, and completes the search.
  assert.equal(run([{ type: "SET_ORIGIN", place: HOME }], to).autoPlanKey, 2);

  const closed = run([{ type: "SET_ORIGIN", place: HOME }, { type: "SET_DESTINATION", place: UCB }]);
  assert.equal(closed.autoPlanKey, 0);
});

test("the trip gives way to what the passenger opens, and Back returns to it without dropping it", () => {
  const trip = run([{ type: "SELECT_JOURNEY", option }]);
  assert.equal(trip.guideAside, false);

  const line = run([{ type: "SELECT_RESULT", result: { type: "line", shortName: "0.100" } as never }], trip);
  assert.equal(line.guideAside, true);
  assert.equal(line.journey, option);

  const back = run([{ type: "RESTORE_VIEW", view: viewOf(trip) }], line);
  assert.equal(back.guideAside, false);
  assert.equal(back.journey, option);

  assert.equal(run([{ type: "SELECT_JOURNEY", option }], line).guideAside, false);
});

test("the lowered card says the next bus and in how long, or where to get off", () => {
  const now = Date.parse("2026-12-28T10:50:00.000Z");
  const moment = (step: JourneyMoment["step"], minutes: number, extra = {}) =>
    ({ step, leg, mode: "bus", title: "Vá a pé até A", until: now + minutes * 60_000, live: false, ...extra }) as JourneyMoment;

  assert.deepEqual(journeyHeadline([moment("go", 2), moment("board", 5)], now), { line: "0.809", text: "passa em 5 min", live: false });
  assert.deepEqual(journeyHeadline([moment("board", -1), moment("alight", 12, { live: true })], now), {
    line: "0.809",
    text: "desça em 12 min",
    live: true,
  });
  assert.equal(journeyHeadline([moment("board", 5, { mode: "metro" })], now)?.text, "Metrô: passa em 5 min");
  assert.deepEqual(journeyHeadline([moment("board", -5), moment("go", 3)], now), { text: "Vá a pé até A" });
  assert.equal(journeyHeadline([moment("alight", -1)], now), null);
});

test("going back to the trip brings back its lines", () => {
  const trip = run([{ type: "SELECT_JOURNEY", option }]);
  const away = run([{ type: "SET_GUIDE_ASIDE", aside: true }, { type: "REMOVE_LINE", line: "0.809" }], trip);
  assert.deepEqual(away.selectedLines, []);
  const back = run([{ type: "SET_GUIDE_ASIDE", aside: false }], away);
  assert.deepEqual([back.selectedLines, back.guideAside], [["0.809"], false]);
});

test("the GPS at the end of a walk goes on to the next step, and otherwise the clock does", () => {
  const walk = { ...leg, mode: "walk" } as JourneyLeg;
  const moments = [
    { step: "go", leg: walk, until: 10 },
    { step: "go", leg: walk, until: 20 },
    { step: "board", leg, until: 30 },
    { step: "alight", leg, until: 40 },
  ] as JourneyMoment[];
  assert.equal(currentMoment(moments, 5, null), 0);
  assert.equal(currentMoment(moments, 5, walk), 2, "at the stop before the time to leave");
  assert.equal(currentMoment(moments, 35, walk), 3);
  assert.equal(currentMoment(moments, 5, { ...walk }), 0, "a walk of another journey");
  assert.equal(currentMoment(moments.slice(0, 2), 5, walk), -1, "nothing left after the last walk");
});

test("dragging moves the card without stealing the list's scroll or sideways gestures", () => {
  const drag = (dx: number, dy: number, inContent = true, scrollTop = 0) => ({ dx, dy, inContent, scrollTop });
  assert.equal(dragMovesSheet(drag(0, -20), "half"), true);
  assert.equal(dragMovesSheet(drag(0, -20), "full"), false, "a full card scrolls");
  assert.equal(dragMovesSheet(drag(0, 20), "full"), true, "pulling down from the top lowers it");
  assert.equal(dragMovesSheet(drag(0, 20, true, 80), "full"), false, "the list goes back to its top first");
  assert.equal(dragMovesSheet(drag(0, 20, false, 80), "full"), true, "the handle always moves it");
  assert.equal(dragMovesSheet(drag(30, 10, false), "half"), false, "sideways belongs to the browser");
});

test("the card of a route stops at a line, at the middle or at the top", () => {
  const { points } = JOURNEY_SHEET;
  assert.equal(getSnapPointFromHeight(12, points), "peek");
  assert.equal(getSnapPointFromHeight(40, points), "half");
  assert.equal(getSnapPointFromHeight(75, points), "full");
  assert.equal(getVelocitySnapPoint(30, -0.8, points), "peek");
  assert.equal(getVelocitySnapPoint(60, -0.8, points), "half");
  assert.equal(getVelocitySnapPoint(40, 0.8, points), "full");
  assert.equal(getVelocitySnapPoint(40, 0.8, points, "peek"), "half", "a quick pull from the line shows the middle first");
  assert.equal(getVelocitySnapPoint(80, 0.8, points, "peek"), "full");
});

test("on a phone on its side, the card goes down from where it really is", () => {
  // 331 px high: the 260 px that the middle needs are 79% of the screen.
  const stops = restingPoints(JOURNEY_SHEET, 331 / 16);
  assert.ok(stops.half > 78 && stops.full >= stops.half && stops.peek < 18);
  assert.equal(getVelocitySnapPoint(45, -0.8, stops), "peek", "a quick pull down");
  assert.equal(getSnapPointFromHeight(40, stops), "peek", "a slow one past the middle of the way");
  assert.equal(getSnapPointFromHeight(70, stops), "half");
  // On its feet nothing changes.
  assert.deepEqual(restingPoints(JOURNEY_SHEET, 844 / 16).full, JOURNEY_SHEET.points.full);
});

const openLine = (shortName: string) => ({ type: "SELECT_RESULT", result: lineSelection(shortName) }) as TransitSelectionAction;
const otherOption = { id: "b", legs: [{ ...leg, line: "0.333" }] } as JourneyOption;
const openThings = ({ selectedLines, focusedLine, selectedStationCode, selectedStopBoard, journey }: TransitSelectionState) =>
  [...selectedLines, focusedLine, selectedStationCode, selectedStopBoard, journey].filter(Boolean);

test("ending a journey always leads to the clean map", () => {
  const board = { type: "OPEN_STOP_BOARD", stop: { stopId: 1, name: "P", lat: -15.8, lng: -47.9, lines: [] } } as TransitSelectionAction;
  const start: TransitSelectionAction = { type: "SELECT_JOURNEY", option };
  for (const actions of [[start], [openLine("0.111"), start], [openLine("0.809"), start], [start, board], [start, openLine("0.222")]]) {
    assert.deepEqual(openThings(run([...actions, { type: "CLEAR_JOURNEY" }])), []);
  }
});

test("going back after a journey ended does not open the lines it had, nor those of a route left for another", () => {
  const before = run([openLine("0.111")]);
  const first = run([{ type: "SELECT_JOURNEY", option }], before);
  const over = run([openLine("0.222")], first);
  const planner = run([{ type: "SET_PLANNER_OPEN", open: true, view: "results" }], first);
  const second = run([{ type: "SELECT_JOURNEY", option: otherOption }], planner);
  const ended = run([{ type: "CLEAR_JOURNEY" }], second);
  // What the browser keeps, also through a reload.
  const kept = (state: TransitSelectionState) => JSON.parse(JSON.stringify(viewOf(state)));
  const back = (to: TransitSelectionState, from: TransitSelectionState) => run([{ type: "RESTORE_VIEW", view: kept(to) }], from);

  for (const left of [second, planner, first]) assert.deepEqual(openThings(back(left, ended)), []);
  assert.equal(back(planner, ended).plannerOpen, true);
  assert.deepEqual(back(over, ended).selectedLines, ["0.222"], "opened by the passenger");
  assert.deepEqual(back(before, ended).selectedLines, ["0.111"], "open before the journey");

  assert.deepEqual(back(first, second).selectedLines, ["0.333"], "the lines are those of the journey in progress");
  assert.equal(back(first, second).focusedLine, "0.333");
  assert.deepEqual(back(over, second).selectedLines, ["0.333", "0.222"]);
  assert.equal(back(over, second).focusedLine, "0.222");
});

const line = (name: string) => ({ ...option, id: name, legs: [{ ...leg, line: name }] }) as JourneyOption;

test("a new search never shows the journey in progress as its answer, late or failed", () => {
  const GUARA = { name: "Estação Guará", lat: -15.82, lng: -47.98 };
  const followed = run([
    { type: "SET_PLANNER_OPEN", open: true },
    { type: "SET_ORIGIN", place: HOME },
    { type: "SET_DESTINATION", place: UCB },
    { type: "PREVIEW_JOURNEY", option },
    { type: "SELECT_JOURNEY", option },
  ]);
  const others = run([{ type: "SET_PLANNER_OPEN", open: true, view: "results" }], followed);
  assert.equal(selectionOnMap(others).journey?.id, "a", "the search it came from is still there");

  // The planner takes its route back as soon as the search is another, until there is an answer.
  const searching = run(
    [{ type: "SET_DESTINATION", place: GUARA }, { type: "PLAN" }, { type: "PREVIEW_JOURNEY", option: null }],
    others,
  );
  const onMap = selectionOnMap(searching);
  assert.deepEqual([onMap.journey, onMap.selectedLines, onMap.destination], [null, [], GUARA]);

  // A failure leaves it without an answer: the journey goes on, and is back once the planner closes.
  const closed = run([{ type: "SET_PLANNER_OPEN", open: false }], searching);
  assert.deepEqual([searching.journey?.id, selectionOnMap(closed).journey?.id], ["a", "a"]);

  const answered = run([{ type: "PREVIEW_JOURNEY", option: line("0.350") }], searching);
  assert.deepEqual(selectionOnMap(answered).selectedLines, ["0.350"]);
});

test("a page loaded again at another address keeps the journey in progress", () => {
  const before = viewOf(run([{ type: "SELECT_JOURNEY", option: line("367.2") }]));
  const load = (link: LinkTarget, view: typeof before | undefined, openPlanner = false) =>
    run([{ type: "HYDRATE_FROM_URL", target: linkToOpen(link, view, option), openPlanner, ride: null, journey: option }]);

  // Back to the other routes of the one followed before.
  const back = load({ line: "367.2" }, before, true);
  assert.deepEqual([back.journey?.id, back.selectedLines, back.plannerOpen], ["a", ["0.809"], true]);

  // A link to another line opens it beside the journey.
  const link = load({ line: "367.2", direction: 1 }, undefined);
  assert.deepEqual([link.journey?.id, link.focusedLine, link.guideAside], ["a", "367.2", true]);
  assert.deepEqual([link.selectedLines, link.lineDirections["367.2"]], [["0.809", "367.2"], 1]);
  const station = load({ station: "GUA" }, undefined);
  assert.deepEqual([station.journey?.id, station.selectedStationCode, station.focusedLine], ["a", "GUA", null]);

  assert.deepEqual(linkToOpen({ line: "0.809" }, viewOf(run([{ type: "SELECT_JOURNEY", option }])), option), { line: "0.809" });
  assert.deepEqual(linkToOpen({ line: "367.2" }, before, null), {}, "nor the lines of one that ended");
});

test("going back never hides the search and the bar behind a planner that is not there", () => {
  const planning = run([
    { type: "SET_PLANNER_OPEN", open: true },
    { type: "SET_ORIGIN", place: HOME },
    { type: "SET_DESTINATION", place: UCB },
  ]);
  const followed = run([{ type: "SELECT_JOURNEY", option }], planning);
  const picking = run([{ type: "START_PICKING", target: "origin" }], planning);
  const views = [INITIAL_TRANSIT_SELECTION_STATE, planning, followed, picking].map(viewOf);
  const load = (journey: JourneyOption | null) =>
    run([{ type: "HYDRATE_FROM_URL", target: {}, openPlanner: false, ride: null, journey }]);
  const pages = [planning, followed, load(null), load(option), run([{ type: "CLEAR_JOURNEY" }], load(option))];

  for (const page of pages) {
    for (const view of views) {
      const back = run([{ type: "RESTORE_VIEW", view }], page);
      assert.equal(back.plannerOpen, view.plannerOpen);
      // The planner takes the place of the rest of the screen, so it has to be drawn.
      assert.ok(back.plannerMounted || !back.plannerOpen);
      assert.ok(back.plannerView === "form" || back.destination, "no routes without a search");
      assert.equal(back.journey, page.journey);
    }
  }
  assert.equal(run([{ type: "RESTORE_VIEW", view: viewOf(planning) }], followed).plannerView, "results", "its search is still there");
});
