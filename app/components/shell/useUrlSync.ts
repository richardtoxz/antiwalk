"use client";

import { useEffect } from "react";
import { readLinkTarget, readPlanLink, writeLinkTarget, type LinkTarget } from "@/lib/navigation/share-link";
import { readActiveJourney } from "@/lib/navigation/journey-guide";
import { readSavedPlaces, type SavedPlaceSlot } from "@/lib/navigation/saved-places";
import { readOwnRide } from "@/lib/transport/rides";
import type { Hydration } from "./useTransitSelection";

export interface UseUrlSyncOptions {
  hydratedFromUrl: boolean;
  focusedLine: string | null;
  focusedDirection: number;
  selectedStationCode: string | null;
  plannerOpen: boolean;
  onHydrate: (payload: Hydration) => void;
  /** A link tapped outside, such as in a notification, while the app is open. */
  onOpenLink: (target: LinkTarget) => void;
}

/**
 * Hydrates initial route/station/planner state from the URL query string once on mount without
 * synchronous setState inside useEffect, and only starts writing URL updates after hydration commits.
 * Preserves window.location.hash (e.g. #bottom-sheet) and ?rota=1 while plannerOpen is true.
 */
export function useUrlSync({
  hydratedFromUrl,
  focusedLine,
  focusedDirection,
  selectedStationCode,
  plannerOpen,
  onHydrate,
  onOpenLink,
}: UseUrlSyncOptions) {
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const search = window.location.search;
      const target = readLinkTarget(search);
      const params = new URLSearchParams(search);
      const openPlanner = params.get("rota") === "1";
      // Shortcuts of the installed app: ?ir=casa and ?ir=trabalho.
      const place = { casa: "home", trabalho: "work" }[params.get("ir") ?? ""] as SavedPlaceSlot | undefined;
      const goTo = place && (readSavedPlaces()[place] ?? null);
      const ride = readOwnRide();
      onHydrate({ target, openPlanner, goTo, ...readPlanLink(search), ride, journey: readActiveJourney() });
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

  useEffect(() => {
    if (!hydratedFromUrl) return;

    const baseQuery = writeLinkTarget(
      focusedLine
        ? { line: focusedLine, direction: focusedDirection }
        : selectedStationCode
          ? { station: selectedStationCode }
          : {},
    );
    const params = new URLSearchParams(baseQuery);
    if (plannerOpen) {
      params.set("rota", "1");
    }
    const queryStr = params.toString();
    const nextSearch = queryStr ? `?${queryStr}` : "";
    const hash = window.location.hash;
    const nextUrl = `${window.location.pathname}${nextSearch}${hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${hash}`;

    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, [hydratedFromUrl, focusedLine, focusedDirection, selectedStationCode, plannerOpen]);
}
