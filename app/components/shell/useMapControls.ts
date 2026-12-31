"use client";

import { useEffect, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { useIsDesktop } from "../sheet/useDraggableSheet.ts";
import { insetBox, topBarBottom } from "./map-padding.ts";

/** All the buttons fit, only the one of the location does, or there is no map left to use. */
export type MapRoom = "all" | "tight" | "none";

/** `free` is the height of the map, in pixels, between the bar at the top and the card. */
export function mapRoom(free: number): MapRoom {
  return free >= 164 ? "all" : free >= 64 ? "tight" : "none";
}

/** On phones, keeps the buttons and the credit of the map right above the card, whatever moves it. */
export function useMapControls(map: maplibregl.Map | null, shellRef: RefObject<HTMLElement | null>) {
  const isDesktop = useIsDesktop();
  useEffect(() => {
    const shell = shellRef.current;
    if (!map || !shell || isDesktop) return;
    const container = map.getContainer();

    const clear = () => {
      container.style.removeProperty("--map-ctrl-bottom");
      delete shell.dataset.mapRoom;
    };
    const place = () => {
      const card = insetBox(shell, "sheet");
      if (!card) return clear();
      container.style.setProperty("--map-ctrl-bottom", `${container.getBoundingClientRect().bottom - card.top}px`);
      shell.dataset.mapRoom = mapRoom(card.top - topBarBottom(shell));
    };

    // It answers between the layout and the paint: the buttons move in the same frame as the card.
    const sizes = new ResizeObserver(place);
    const watched = new Set<Element>();
    const watch = () => {
      const now = new Set<Element>([container, ...shell.querySelectorAll("[data-map-inset]")]);
      for (const element of watched) if (!now.has(element)) sizes.unobserve(element);
      for (const element of now) if (!watched.has(element)) sizes.observe(element);
      const left = [...watched].some((element) => !now.has(element));
      watched.clear();
      now.forEach((element) => watched.add(element));
      if (left) place();
    };
    watch();
    // The cards come and go with what the passenger opens, and one of them is loaded later.
    const cards = new MutationObserver(watch);
    cards.observe(shell, { childList: true, subtree: true });
    return () => {
      cards.disconnect();
      sizes.disconnect();
      clear();
    };
  }, [map, shellRef, isDesktop]);
}
