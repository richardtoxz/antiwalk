"use client";

import { useCallback, useReducer } from "react";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import type { LinkTarget } from "@/lib/navigation/share-link";
import type { SavedPlaceSlot } from "@/lib/navigation/saved-places";
import type { JourneyOption, Place } from "@/lib/transport/journeys";
import type { OwnRide } from "@/lib/transport/rides";
import type { BusRouteDetailsResponse, MetroStation, SearchSelection } from "@/lib/transport/types";
import type { NavTab } from "../BottomNav";

export type PickingTarget = "origin" | "destination" | "saved-home" | "saved-work";

/** A stop to board a line at, and the trip when it was one of its arrivals. */
export interface Boarding {
  stopId: number;
  tripId?: number;
}

export interface TransitSelectionState {
  hydratedFromUrl: boolean;
  selectedLines: string[];
  focusedLine: string | null;
  lineDirections: Record<string, number>;
  /** Where each line was opened from: it shows the direction to board there, until another is chosen. */
  boardings: Record<string, Boarding>;
  selectedStationCode: string | null;
  selectedPlatform: string | null;
  selectedStopId: number | null;
  selectedStopBoard: FavoriteStop | null;
  routeOverrides: Record<string, number>;
  activeTab: NavTab;
  nearbyOpen: boolean;
  plannerOpen: boolean;
  plannerMounted: boolean;
  /** On phones the search fields and the routes found take turns: the routes leave the map in view. */
  plannerView: PlannerView;
  /** The route the planner is showing on the map, before the passenger follows one. */
  preview: JourneyOption | null;
  origin: Place | null;
  destination: Place | null;
  autoPlanKey: number;
  /** A search was already made here: changing it waits for the button, so that several changes are one search. */
  searched: boolean;
  picking: PickingTarget | null;
  journey: JourneyOption | null;
  /** On phones, something else opened over the journey: its card gives way until the passenger returns to it. */
  guideAside: boolean;
  /** Counts the views that take the place of the current one in the history: those Back and Forward bring, and the end of a journey. */
  restores: number;
}

export type PlannerView = "form" | "results";

/** What a journey opens by itself. */
const openedBy = (option: JourneyOption) => {
  const { selectedLines, focusedLine, selectedStationCode } = transitSelectionReducer(INITIAL_TRANSIT_SELECTION_STATE, {
    type: "SELECT_JOURNEY",
    option,
  });
  return { selectedLines, focusedLine, selectedStationCode };
};

/**
 * What the Back button returns to. The journey in progress is not part of it: Back never drops it, nor
 * brings back one that ended. What it had opened is told apart for that.
 */
export const viewOf = ({
  selectedLines, focusedLine, selectedStationCode, selectedStopId, selectedStopBoard,
  activeTab, nearbyOpen, plannerOpen, plannerView, picking, guideAside, journey,
}: TransitSelectionState) => ({
  selectedLines, focusedLine, selectedStationCode, selectedStopId, selectedStopBoard,
  activeTab, nearbyOpen, plannerOpen, plannerView, picking, guideAside,
  ofJourney: journey && openedBy(journey),
});
export type TransitView = ReturnType<typeof viewOf>;

/**
 * What to open of a link. Back can load the page again at the address of a journey that ended or gave
 * way to another: what that one had opened is not something to open.
 */
export function linkToOpen(link: LinkTarget, view: TransitView | undefined, journey: JourneyOption | null): LinkTarget {
  const past = view?.ofJourney;
  const own = journey && openedBy(journey);
  const left =
    (link.line && past?.selectedLines.includes(link.line) && !own?.selectedLines.includes(link.line)) ||
    (link.station && link.station === past?.selectedStationCode && link.station !== own?.selectedStationCode);
  return left ? {} : link;
}

/**
 * What the map shows: a route being looked at in the planner is there as it will be once followed, with its
 * lines and their buses. While there is none, the journey in progress is not the answer to what was asked.
 */
export function selectionOnMap(state: TransitSelectionState): TransitSelectionState {
  if (!state.plannerOpen) return state;
  if (state.preview) return transitSelectionReducer(state, { type: "SELECT_JOURNEY", option: state.preview });
  return state.journey ? transitSelectionReducer(state, { type: "CLEAR_JOURNEY" }) : state;
}

/** What the page opens with: the link and what this device left open. */
export interface Hydration {
  target: LinkTarget;
  openPlanner: boolean;
  /** A saved place to plan to right away; null when it was not set yet. */
  goTo?: Place | null;
  /** Where that plan leaves from, instead of the current location. */
  from?: Place | null;
  ride: OwnRide | null;
  journey?: JourneyOption | null;
}

export type TransitSelectionAction =
  | ({ type: "HYDRATE_FROM_URL" } & Hydration)
  | { type: "RESTORE_VIEW"; view: TransitView }
  | { type: "SELECT_RESULT"; result: SearchSelection; boarding?: Boarding }
  | { type: "SELECT_STATION_CODE"; code: string | null }
  | { type: "SELECT_FOCUSED_LINE"; line: string | null }
  | { type: "REMOVE_LINE"; line: string }
  | { type: "CHANGE_LINE_DIRECTION"; line: string; directionId: number }
  | { type: "SELECT_PLATFORM"; platform: string | null }
  | { type: "SELECT_STOP"; stopId: number | null; lineShortName?: string }
  | { type: "OPEN_STOP_BOARD"; stop: FavoriteStop }
  | { type: "CLOSE_STOP_BOARD" }
  | { type: "SELECT_JOURNEY"; option: JourneyOption }
  | { type: "CLEAR_JOURNEY" }
  | { type: "OPEN_PLANNER_TO"; destination: Place }
  | { type: "SET_PLANNER_OPEN"; open: boolean; view?: PlannerView }
  | { type: "PLAN" }
  | { type: "PREVIEW_JOURNEY"; option: JourneyOption | null }
  | { type: "SET_GUIDE_ASIDE"; aside: boolean }
  | { type: "SET_ORIGIN"; place: Place | null }
  | { type: "SET_DESTINATION"; place: Place | null }
  | { type: "START_PICKING"; target: PickingTarget }
  | { type: "CANCEL_PICKING" }
  | { type: "COMPLETE_PICKING"; place: Place }
  | { type: "SELECT_NAV_TAB"; tab: NavTab }
  | { type: "SET_ACTIVE_TAB"; tab: NavTab }
  | { type: "SET_NEARBY_OPEN"; open: boolean };

export const INITIAL_TRANSIT_SELECTION_STATE: TransitSelectionState = {
  hydratedFromUrl: false,
  selectedLines: [],
  focusedLine: null,
  lineDirections: {},
  boardings: {},
  selectedStationCode: null,
  selectedPlatform: null,
  selectedStopId: null,
  selectedStopBoard: null,
  routeOverrides: {},
  activeTab: "explore",
  nearbyOpen: false,
  plannerOpen: false,
  plannerMounted: false,
  plannerView: "form",
  preview: null,
  origin: null,
  destination: null,
  autoPlanKey: 0,
  searched: false,
  picking: null,
  journey: null,
  guideAside: false,
  restores: 0,
};

function parseValidRouteId(raw: number | string | undefined | null): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

const bothEnds = ({ origin, destination }: TransitSelectionState) => Boolean(origin && destination);

function planned(state: TransitSelectionState): TransitSelectionState {
  return state.plannerOpen && bothEnds(state)
    ? { ...state, autoPlanKey: state.autoPlanKey + 1, plannerView: "results", searched: true }
    : state;
}

/** The first time both ends are known there is nothing left to ask: search right away and leave the fields. */
const plannedOnce = (state: TransitSelectionState) => (state.searched ? state : planned(state));

export function transitSelectionReducer(
  state: TransitSelectionState,
  action: TransitSelectionAction,
): TransitSelectionState {
  switch (action.type) {
    case "HYDRATE_FROM_URL": {
      if (state.hydratedFromUrl) return state;
      if (action.goTo !== undefined) {
        const opened = transitSelectionReducer(state, { ...action, goTo: undefined });
        return action.goTo
          ? transitSelectionReducer(
              { ...opened, origin: action.from ?? opened.origin },
              { type: "OPEN_PLANNER_TO", destination: action.goTo },
            )
          : { ...opened, activeTab: "saved" };
      }
      const next: TransitSelectionState = {
        ...state,
        hydratedFromUrl: true,
        plannerOpen: action.openPlanner || state.plannerOpen,
        plannerMounted: action.openPlanner || state.plannerMounted,
      };
      if (action.target.line) {
        const line = action.target.line;
        next.selectedLines = state.selectedLines.includes(line)
          ? state.selectedLines
          : [...state.selectedLines, line];
        next.focusedLine = line;
        next.lineDirections = {
          ...state.lineDirections,
          [line]: action.target.direction ?? state.lineDirections[line] ?? 0,
        };
      } else if (action.target.stop) {
        next.selectedStopBoard = { ...action.target.stop, lines: [] };
      } else if (action.target.station) {
        next.selectedStationCode = action.target.station;
        next.focusedLine = null;
        next.selectedPlatform = null;
      } else if (action.ride) {
        const line = action.ride.line;
        next.selectedLines = state.selectedLines.includes(line)
          ? state.selectedLines
          : [...state.selectedLines, line];
        next.focusedLine = line;
        next.lineDirections = {
          ...state.lineDirections,
          [line]: action.ride.directionId,
        };
      }
      if (action.journey) {
        // The journey left open here comes back, and gives way when the link asks for something outside it.
        const resumed = transitSelectionReducer(next, { type: "SELECT_JOURNEY", option: action.journey });
        const { line, station } = action.target;
        if (next.selectedStopBoard) {
          return {
            ...resumed,
            selectedStopBoard: next.selectedStopBoard,
            selectedStationCode: null,
            plannerOpen: next.plannerOpen,
            guideAside: true,
          };
        }
        if ((!line || resumed.selectedLines.includes(line)) && (!station || station === resumed.selectedStationCode)) {
          return { ...resumed, focusedLine: line ?? resumed.focusedLine, plannerOpen: next.plannerOpen };
        }
        return {
          ...resumed,
          selectedLines: [...new Set([...resumed.selectedLines, ...next.selectedLines])],
          lineDirections: { ...resumed.lineDirections, ...next.lineDirections },
          focusedLine: next.focusedLine,
          selectedStationCode: station ?? resumed.selectedStationCode,
          plannerOpen: next.plannerOpen,
          guideAside: true,
        };
      }
      return next;
    }

    case "RESTORE_VIEW": {
      const { ofJourney, ...view } = action.view;
      const others = view.selectedLines.filter((line) => !ofJourney?.selectedLines.includes(line));
      const station = view.selectedStationCode === ofJourney?.selectedStationCode ? null : view.selectedStationCode;
      // The lines of the journey in progress go back to the map with it.
      const own = state.journey && (ofJourney || (!others.length && !station)) ? openedBy(state.journey) : null;
      const selectedLines = [...new Set([...(own?.selectedLines ?? []), ...others])];
      const selectedStationCode = station ?? own?.selectedStationCode ?? null;
      const focusedLine =
        view.focusedLine && selectedLines.includes(view.focusedLine)
          ? view.focusedLine
          : station
            ? null
            : (own?.focusedLine ?? others.at(-1) ?? null);
      return {
        ...state,
        ...view,
        selectedLines,
        focusedLine,
        selectedStationCode,
        // The page may have been loaded again since: the planner was never open in it, and has no search to show.
        plannerMounted: state.plannerMounted || view.plannerOpen,
        plannerView: state.destination ? view.plannerView : "form",
        restores: state.restores + 1,
      };
    }

    case "SELECT_RESULT": {
      const base: TransitSelectionState = {
        ...state,
        selectedStopId: action.boarding?.stopId ?? null,
        selectedStopBoard: null,
        nearbyOpen: false,
        activeTab: "explore",
        plannerOpen: false,
        picking: null,
        guideAside: true,
      };
      if (action.result.type === "station") {
        const changedStation = state.selectedStationCode !== action.result.stationCode;
        return {
          ...base,
          selectedStationCode: action.result.stationCode,
          focusedLine: null,
          selectedPlatform: changedStation ? null : state.selectedPlatform,
        };
      }
      const line = action.result.shortName;
      const selectedLines = state.selectedLines.includes(line)
        ? state.selectedLines
        : [...state.selectedLines, line];
      const lineDirections =
        state.lineDirections[line] !== undefined
          ? state.lineDirections
          : { ...state.lineDirections, [line]: 0 };
      return {
        ...base,
        selectedLines,
        focusedLine: line,
        lineDirections,
        boardings: action.boarding ? { ...state.boardings, [line]: action.boarding } : state.boardings,
      };
    }

    case "SELECT_STATION_CODE": {
      if (action.code === null) {
        // Closing station automatically refocuses the most recently selected bus line (prevents zombie lines).
        const nextFocused =
          state.focusedLine !== null
            ? state.focusedLine
            : state.selectedLines.length > 0
              ? state.selectedLines[state.selectedLines.length - 1]
              : null;
        return {
          ...state,
          selectedStationCode: null,
          selectedPlatform: null,
          focusedLine: nextFocused,
        };
      }
      const changedStation = state.selectedStationCode !== action.code;
      return {
        ...state,
        selectedStationCode: action.code,
        selectedPlatform: changedStation ? null : state.selectedPlatform,
        selectedStopBoard: null,
        focusedLine: null,
        activeTab: "explore",
        nearbyOpen: false,
        guideAside: true,
      };
    }

    case "SELECT_FOCUSED_LINE": {
      if (action.line === state.focusedLine && state.selectedStopBoard === null) return state;
      return {
        ...state,
        focusedLine: action.line,
        selectedStopId: null,
        selectedStopBoard: null,
      };
    }

    case "REMOVE_LINE": {
      const remaining = state.selectedLines.filter((l) => l !== action.line);
      const nextDirections = { ...state.lineDirections };
      delete nextDirections[action.line];
      const nextOverrides = { ...state.routeOverrides };
      delete nextOverrides[action.line];
      const nextBoardings = { ...state.boardings };
      delete nextBoardings[action.line];
      const removedFocused = state.focusedLine === action.line;
      return {
        ...state,
        selectedLines: remaining,
        lineDirections: nextDirections,
        routeOverrides: nextOverrides,
        boardings: nextBoardings,
        focusedLine: removedFocused
          ? remaining.length > 0
            ? remaining[remaining.length - 1]
            : null
          : state.focusedLine,
        selectedStopId: removedFocused ? null : state.selectedStopId,
      };
    }

    case "CHANGE_LINE_DIRECTION": {
      const { [action.line]: boarding, ...boardings } = state.boardings;
      if (boarding === undefined && state.lineDirections[action.line] === action.directionId) return state;
      return {
        ...state,
        boardings,
        lineDirections: {
          ...state.lineDirections,
          [action.line]: action.directionId,
        },
        selectedStopId: action.line === state.focusedLine ? null : state.selectedStopId,
      };
    }

    case "SELECT_PLATFORM": {
      return { ...state, selectedPlatform: action.platform };
    }

    case "SELECT_STOP": {
      if (action.lineShortName) {
        const line = action.lineShortName;
        const selectedLines = state.selectedLines.includes(line)
          ? state.selectedLines
          : [...state.selectedLines, line];
        return {
          ...state,
          selectedLines,
          focusedLine: line,
          selectedStopId: action.stopId,
          selectedStopBoard: null,
          activeTab: "explore",
          nearbyOpen: false,
          guideAside: true,
        };
      }
      return { ...state, selectedStopId: action.stopId, selectedStopBoard: null };
    }

    case "OPEN_STOP_BOARD": {
      return {
        ...state,
        selectedStopBoard: action.stop,
        selectedStationCode: null,
        selectedPlatform: null,
        nearbyOpen: false,
        plannerOpen: false,
        picking: null,
        activeTab: "explore",
        guideAside: true,
      };
    }

    case "CLOSE_STOP_BOARD": {
      // Closing stop board returns cleanly to the focused/last selected line without leaving zombie lines.
      const nextFocused =
        state.focusedLine !== null
          ? state.focusedLine
          : state.selectedLines.length > 0
            ? state.selectedLines[state.selectedLines.length - 1]
            : null;
      return {
        ...state,
        selectedStopBoard: null,
        focusedLine: nextFocused,
      };
    }

    case "SELECT_JOURNEY": {
      const busLegs = action.option.legs.filter(
        (leg): leg is typeof leg & { line: string } =>
          leg.mode === "bus" && typeof leg.line === "string" && leg.line.trim().length > 0,
      );
      const nextLines = [...new Set(busLegs.map((leg) => leg.line.trim()))];
      const nextOverrides: Record<string, number> = {};
      const nextDirections: Record<string, number> = {};

      for (const leg of busLegs) {
        const line = leg.line.trim();
        const routeId = parseValidRouteId(leg.routeId);
        if (routeId !== null) {
          nextOverrides[line] = routeId;
        }
        nextDirections[line] = leg.directionId ?? 0;
      }

      const metroLeg = action.option.legs.find((leg) => leg.mode === "metro");
      const rawMetroCode = metroLeg?.from.id?.startsWith("metro:")
        ? metroLeg.from.id.split(":")[1]?.trim().toUpperCase()
        : "";
      const nextStationCode = rawMetroCode || null;

      return {
        ...state,
        journey: action.option,
        guideAside: false,
        plannerOpen: false,
        nearbyOpen: false,
        picking: null,
        activeTab: "explore",
        selectedLines: nextLines,
        routeOverrides: nextOverrides,
        lineDirections: nextDirections,
        boardings: {},
        focusedLine: nextLines[0] ?? null,
        selectedStationCode: nextStationCode,
        selectedPlatform: null,
        selectedStopId: null,
        selectedStopBoard: null,
      };
    }

    case "CLEAR_JOURNEY": {
      return {
        ...state,
        journey: null,
        guideAside: false,
        selectedLines: [],
        focusedLine: null,
        lineDirections: {},
        boardings: {},
        routeOverrides: {},
        selectedStationCode: null,
        selectedPlatform: null,
        selectedStopId: null,
        selectedStopBoard: null,
        // Back would otherwise open the lines of the journey that ended.
        restores: state.restores + 1,
      };
    }

    case "OPEN_PLANNER_TO": {
      return {
        ...state,
        destination: action.destination,
        // Without an origin, the planner looks for the current location first.
        autoPlanKey: state.autoPlanKey + 1,
        searched: Boolean(state.origin),
        plannerView: "results",
        plannerOpen: true,
        plannerMounted: true,
        nearbyOpen: false,
        picking: null,
      };
    }

    case "SET_PLANNER_OPEN": {
      return {
        ...state,
        plannerOpen: action.open,
        plannerMounted: state.plannerMounted || action.open,
        plannerView: action.view ?? state.plannerView,
        searched: bothEnds(state) || (state.plannerOpen && state.searched),
        picking: action.open ? null : state.picking,
      };
    }

    case "PLAN": {
      return planned(state);
    }

    case "PREVIEW_JOURNEY": {
      return { ...state, preview: action.option };
    }

    case "SET_GUIDE_ASIDE": {
      // Its lines may have been closed or turned around meanwhile: they come back with it.
      if (!action.aside && state.journey) return transitSelectionReducer(state, { type: "SELECT_JOURNEY", option: state.journey });
      return { ...state, guideAside: action.aside, activeTab: "explore", nearbyOpen: false };
    }

    case "SET_ORIGIN": {
      return action.place ? plannedOnce({ ...state, origin: action.place }) : { ...state, origin: null };
    }

    case "SET_DESTINATION": {
      return action.place ? plannedOnce({ ...state, destination: action.place }) : { ...state, destination: null };
    }

    case "START_PICKING": {
      return {
        ...state,
        picking: action.target,
        plannerOpen: false,
        nearbyOpen: false,
        activeTab:
          action.target === "saved-home" || action.target === "saved-work"
            ? "explore"
            : state.activeTab,
      };
    }

    case "CANCEL_PICKING": {
      if (state.picking === "origin" || state.picking === "destination") {
        return {
          ...state,
          picking: null,
          plannerOpen: true,
          plannerMounted: true,
        };
      }
      if (state.picking === "saved-home" || state.picking === "saved-work") {
        return {
          ...state,
          picking: null,
          activeTab: "saved",
        };
      }
      return { ...state, picking: null };
    }

    case "COMPLETE_PICKING": {
      if (state.picking === "origin") {
        return plannedOnce({
          ...state,
          origin: action.place,
          picking: null,
          plannerOpen: true,
          plannerMounted: true,
          plannerView: "form",
        });
      }
      if (state.picking === "destination") {
        return plannedOnce({
          ...state,
          destination: action.place,
          picking: null,
          plannerOpen: true,
          plannerMounted: true,
          plannerView: "form",
        });
      }
      if (state.picking === "saved-home" || state.picking === "saved-work") {
        return {
          ...state,
          picking: null,
          activeTab: "saved",
        };
      }
      return { ...state, picking: null };
    }

    case "SELECT_NAV_TAB": {
      return {
        ...state,
        plannerOpen: false,
        picking: null,
        nearbyOpen: false,
        activeTab: state.activeTab === action.tab && action.tab !== "explore" ? "explore" : action.tab,
      };
    }

    case "SET_ACTIVE_TAB": {
      return { ...state, activeTab: action.tab };
    }

    case "SET_NEARBY_OPEN": {
      return {
        ...state,
        nearbyOpen: action.open,
        selectedStopBoard: action.open ? null : state.selectedStopBoard,
      };
    }

    default:
      return state;
  }
}

/** Derives a valid platform key from station metadata without needing a setState effect. */
export function resolveEffectivePlatform(
  station: MetroStation | undefined,
  selectedPlatform: string | null,
): string | null {
  if (!station) return null;
  const platforms = Object.keys(station.plataformas ?? {});
  if (platforms.length === 0) return null;
  if (selectedPlatform && platforms.includes(selectedPlatform)) return selectedPlatform;
  return platforms[0] ?? null;
}

/** Derives valid direction IDs per selected line without needing a setState effect. */
export function resolveEffectiveDirections(
  selectedLines: string[],
  lineDirections: Record<string, number>,
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>,
  boardings: Record<string, Boarding> = {},
): Record<string, number> {
  const resolved: Record<string, number> = {};
  for (const line of selectedLines) {
    const { directions, trips } = activeBusRoutesData[line] ?? {};
    const boarding = boardings[line];
    const boardable = directions
      // Nobody boards at the last stop: at a terminal, the bus to take goes the other way.
      ?.filter((d) => d.tripDetails?.stops.slice(0, -1).some((stop) => stop.stopId === boarding?.stopId))
      .map((d) => d.directionId);
    const stored =
      trips?.find((trip) => Number(trip.tripId) === boarding?.tripId)?.directionId ??
      (boardable?.length && !boardable.includes(lineDirections[line]) ? boardable[0] : lineDirections[line]);
    if (directions && directions.length > 0) {
      const isValid = stored !== undefined && directions.some((d) => d.directionId === stored);
      resolved[line] = isValid ? stored : directions[0].directionId;
    } else {
      resolved[line] = stored ?? 0;
    }
  }
  return resolved;
}

export function useTransitSelection() {
  const [state, dispatch] = useReducer(transitSelectionReducer, INITIAL_TRANSIT_SELECTION_STATE);

  const hydrateFromUrl = useCallback(
    (payload: Hydration) => {
      dispatch({ type: "HYDRATE_FROM_URL", ...payload });
    },
    [],
  );

  const restoreView = useCallback((view: TransitView) => {
    dispatch({ type: "RESTORE_VIEW", view });
  }, []);

  const selectResult = useCallback((result: SearchSelection, boarding?: Boarding) => {
    dispatch({ type: "SELECT_RESULT", result, boarding });
  }, []);

  const selectStationCode = useCallback((code: string | null) => {
    dispatch({ type: "SELECT_STATION_CODE", code });
  }, []);

  const selectFocusedLine = useCallback((line: string | null) => {
    dispatch({ type: "SELECT_FOCUSED_LINE", line });
  }, []);

  const removeLine = useCallback((line: string) => {
    dispatch({ type: "REMOVE_LINE", line });
  }, []);

  const changeLineDirection = useCallback((line: string, directionId: number) => {
    dispatch({ type: "CHANGE_LINE_DIRECTION", line, directionId });
  }, []);

  const selectPlatform = useCallback((platform: string | null) => {
    dispatch({ type: "SELECT_PLATFORM", platform });
  }, []);

  const selectStop = useCallback((stopId: number | null, lineShortName?: string) => {
    dispatch({ type: "SELECT_STOP", stopId, lineShortName });
  }, []);

  const openStopBoard = useCallback((stop: FavoriteStop) => {
    dispatch({ type: "OPEN_STOP_BOARD", stop });
  }, []);

  const closeStopBoard = useCallback(() => {
    dispatch({ type: "CLOSE_STOP_BOARD" });
  }, []);

  const selectJourney = useCallback((option: JourneyOption) => {
    dispatch({ type: "SELECT_JOURNEY", option });
  }, []);

  const clearJourney = useCallback(() => {
    dispatch({ type: "CLEAR_JOURNEY" });
  }, []);

  const openPlannerTo = useCallback((destination: Place) => {
    dispatch({ type: "OPEN_PLANNER_TO", destination });
  }, []);

  const setPlannerOpen = useCallback((open: boolean, view?: PlannerView) => {
    dispatch({ type: "SET_PLANNER_OPEN", open, view });
  }, []);

  const plan = useCallback(() => {
    dispatch({ type: "PLAN" });
  }, []);

  const previewJourney = useCallback((option: JourneyOption | null) => {
    dispatch({ type: "PREVIEW_JOURNEY", option });
  }, []);

  const setGuideAside = useCallback((aside: boolean) => {
    dispatch({ type: "SET_GUIDE_ASIDE", aside });
  }, []);

  const closePlanner = useCallback(() => {
    dispatch({ type: "SET_PLANNER_OPEN", open: false });
  }, []);

  const setOrigin = useCallback((place: Place | null) => {
    dispatch({ type: "SET_ORIGIN", place });
  }, []);

  const setDestination = useCallback((place: Place | null) => {
    dispatch({ type: "SET_DESTINATION", place });
  }, []);

  const startPicking = useCallback((target: PickingTarget) => {
    dispatch({ type: "START_PICKING", target });
  }, []);

  const startPickingSavedPlace = useCallback((slot: SavedPlaceSlot) => {
    dispatch({ type: "START_PICKING", target: slot === "home" ? "saved-home" : "saved-work" });
  }, []);

  const cancelPicking = useCallback(() => {
    dispatch({ type: "CANCEL_PICKING" });
  }, []);

  const completePicking = useCallback((place: Place) => {
    dispatch({ type: "COMPLETE_PICKING", place });
  }, []);

  const selectNavTab = useCallback((tab: NavTab) => {
    dispatch({ type: "SELECT_NAV_TAB", tab });
  }, []);

  const setActiveTab = useCallback((tab: NavTab) => {
    dispatch({ type: "SET_ACTIVE_TAB", tab });
  }, []);

  const setNearbyOpen = useCallback((open: boolean) => {
    dispatch({ type: "SET_NEARBY_OPEN", open });
  }, []);

  return {
    state,
    hydrateFromUrl,
    restoreView,
    selectResult,
    selectStationCode,
    selectFocusedLine,
    removeLine,
    changeLineDirection,
    selectPlatform,
    selectStop,
    openStopBoard,
    closeStopBoard,
    selectJourney,
    clearJourney,
    openPlannerTo,
    setPlannerOpen,
    plan,
    previewJourney,
    setGuideAside,
    closePlanner,
    setOrigin,
    setDestination,
    startPicking,
    startPickingSavedPlace,
    cancelPicking,
    completePicking,
    selectNavTab,
    setActiveTab,
    setNearbyOpen,
  };
}
