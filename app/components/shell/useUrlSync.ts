"use client";

import { useCallback, useEffect, useRef } from "react";
import { readLinkTarget, readPlanLink, writeLinkTarget, type LinkTarget } from "@/lib/navigation/share-link";
import { readActiveJourney } from "@/lib/navigation/journey-guide";
import { readSavedPlaces, type SavedPlaceSlot } from "@/lib/navigation/saved-places";
import { readOwnRide } from "@/lib/transport/rides";
import { viewOf, type Hydration, type TransitSelectionState, type TransitView } from "./useTransitSelection";

export interface UseUrlSyncOptions {
  state: TransitSelectionState;
  focusedDirection: number;
  /** The phone shows one card at a time: there, what the planner and the journey show are screens of their own. */
  phone: boolean;
  onHydrate: (payload: Hydration) => void;
  /** The Back or Forward button of the browser. */
  onRestoreView: (view: TransitView) => void;
  /** A link tapped outside, such as in a notification, while the app is open. */
  onOpenLink: (target: LinkTarget) => void;
}

/** What this app keeps in each entry of the browser history. */
interface HistoryEntry {
  view: TransitView;
  /** Names the screen: a change of it is what Back undoes. */
  screen: string;
  previous?: string;
}

// The script in the layout reads it too.
const HISTORY_KEY = "antiwalk";
const readEntry = (state: unknown) => (state as Record<string, HistoryEntry | undefined> | null)?.[HISTORY_KEY];

/**
 * Opens what the link asks for once on mount, then keeps the address and the browser history in
 * step with the screen: a new screen is a new entry, so Back closes it instead of leaving the app.
 */
export function useUrlSync({ state, focusedDirection, phone, onHydrate, onRestoreView, onOpenLink }: UseUrlSyncOptions) {
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const search = window.location.search;
      const journey = readActiveJourney();
      // Back can load the page again at the address of a journey that ended: its line is not something to open.
      const { ofJourney } = readEntry(window.history.state)?.view ?? {};
      const link = readLinkTarget(search);
      const ended =
        !journey &&
        ((link.line && ofJourney?.selectedLines.includes(link.line)) || (link.station && link.station === ofJourney?.selectedStationCode));
      const target = ended ? {} : link;
      const params = new URLSearchParams(search);
      const openPlanner = params.get("rota") === "1";
      // Shortcuts of the installed app: ?ir=casa and ?ir=trabalho.
      const place = { casa: "home", trabalho: "work" }[params.get("ir") ?? ""] as SavedPlaceSlot | undefined;
      const goTo = place && (readSavedPlaces()[place] ?? null);
      const ride = readOwnRide();
      onHydrate({ target, openPlanner, goTo, ...readPlanLink(search), ride, journey });
    });
    return () => {
      cancelled = true;
    };
  }, [onHydrate]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "open-link") onOpenLink(readLinkTarget(String(event.data.search)));
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [onOpenLink]);

  const restoredRef = useRef(-1);
  // Closing a screen goes back to the entry before it, which the browser does a moment later.
  const closingRef = useRef(false);

  const write = useCallback(() => {
    if (!state.hydratedFromUrl || closingRef.current) return;
    const view = viewOf(state);
    const { focusedLine, selectedStationCode, selectedStopBoard, activeTab, nearbyOpen, plannerOpen, plannerView, picking, guideAside } = view;
    const base = writeLinkTarget(
      selectedStopBoard
        ? { stop: selectedStopBoard }
        : focusedLine
          ? { line: focusedLine, direction: focusedDirection }
          : selectedStationCode
            ? { station: selectedStationCode }
            : {},
    );
    const search = plannerOpen ? `${base ? `${base}&` : "?"}rota=1` : base;
    const url = `${window.location.pathname}${search}${window.location.hash}`;
    const screen = [
      focusedLine, selectedStationCode, selectedStopBoard?.stopId, activeTab, nearbyOpen, plannerOpen, picking,
      phone && plannerOpen && plannerView, phone && Boolean(state.journey) && guideAside,
    ].join("|");
    const entry = readEntry(window.history.state);
    const sameEntry = restoredRef.current !== state.restores || !entry || entry.screen === screen;
    restoredRef.current = state.restores;

    if (sameEntry) {
      const next: HistoryEntry = { view, screen, previous: entry?.previous };
      window.history.replaceState({ ...window.history.state, [HISTORY_KEY]: next }, "", url);
    } else if (entry.previous === screen) {
      closingRef.current = true;
      window.history.back();
    } else {
      const next: HistoryEntry = { view, screen, previous: entry.screen };
      window.history.pushState({ [HISTORY_KEY]: next }, "", url);
    }
  }, [state, focusedDirection, phone]);

  useEffect(write, [write]);

  useEffect(() => {
    // Sent by the script in the layout, which hears the browser before the router does.
    const onBack = (event: Event) => {
      event.preventDefault();
      const closing = closingRef.current;
      closingRef.current = false;
      if (closing) write();
      else onRestoreView((event as CustomEvent<HistoryEntry>).detail.view);
    };
    window.addEventListener("antiwalk-back", onBack);
    return () => window.removeEventListener("antiwalk-back", onBack);
  }, [write, onRestoreView]);
}
