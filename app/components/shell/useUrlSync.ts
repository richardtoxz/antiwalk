"use client";

import { useEffect } from "react";
import { readLinkTarget, writeLinkTarget, type LinkTarget } from "@/lib/navigation/share-link";
import { readActiveJourney } from "@/lib/navigation/journey-guide";
import type { JourneyOption } from "@/lib/transport/journeys";
import { readOwnRide, type OwnRide } from "@/lib/transport/rides";

export interface UseUrlSyncOptions {
  hydratedFromUrl: boolean;
  focusedLine: string | null;
  focusedDirection: number;
  selectedStationCode: string | null;
  plannerOpen: boolean;
  onHydrate: (payload: { target: LinkTarget; openPlanner: boolean; ride: OwnRide | null; journey: JourneyOption | null }) => void;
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
}: UseUrlSyncOptions) {
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const search = window.location.search;
      const target = readLinkTarget(search);
      const openPlanner = new URLSearchParams(search).get("rota") === "1";
      const ride = readOwnRide();
      onHydrate({ target, openPlanner, ride, journey: readActiveJourney() });
    });
    return () => {
      cancelled = true;
    };
  }, [onHydrate]);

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
