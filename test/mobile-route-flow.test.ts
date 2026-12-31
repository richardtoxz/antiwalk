import assert from "node:assert/strict";
import test from "node:test";
import { JOURNEY_SHEET, dragMovesSheet, getSnapPointFromHeight, getVelocitySnapPoint } from "../app/components/sheet/useDraggableSheet.ts";
import {
  INITIAL_TRANSIT_SELECTION_STATE,
  transitSelectionReducer,
  viewOf,
  type TransitSelectionAction,
  type TransitSelectionState,
} from "../app/components/shell/useTransitSelection.ts";
import { journeyHeadline, type JourneyMoment } from "../lib/navigation/journey-guide.ts";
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
  assert.deepEqual([picked.autoPlanKey, picked.plannerView, picked.plannerOpen], [2, "results", true]);
});

test("a destination from the search bar goes to the routes, and a saved place outside the planner does not", () => {
  const to = run([{ type: "OPEN_PLANNER_TO", destination: UCB }]);
  assert.deepEqual([to.plannerOpen, to.plannerView, to.autoPlanKey], [true, "results", 1]);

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
