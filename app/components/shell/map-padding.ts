export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Padding that keeps fitted content inside the visible map: beside the left column on wide
 * screens, between the search bar (or the journey guide) and the bottom sheet (or BottomNav dock) on phones.
 * Uses semantic data-map-inset attributes scoped to the shell container rather than ARIA roles.
 */
export function visibleMapPadding(
  focusedSheet: boolean,
  container?: HTMLElement | null,
): MapPadding {
  const root: ParentNode = container ?? document;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // One card gives way to another but stays in the page: only what is on the screen counts.
  const box = (name: string) =>
    [...root.querySelectorAll<HTMLElement>(`[data-map-inset="${name}"]`)]
      .filter((element) => getComputedStyle(element).visibility !== "hidden")
      .map((element) => element.getBoundingClientRect())
      .find(({ height }) => height > 0);
  const sheet = box("sheet");
  const sidebar = box("nav");
  // A phone on its side has no height to spare for them.
  const routeCard = vh >= 480 && container?.hasAttribute("data-route-card");

  const padding: MapPadding =
    vw >= 768
      ? {
          top: 48,
          right: 72,
          bottom: 48,
          left:
            (sheet && sheet.width > 0
              ? sheet.right
              : focusedSheet
                ? vw >= 1024
                  ? 496
                  : 456
                : (sidebar?.right ?? 80)) + 32,
        }
      : {
          // With the card of a route, the credits and the buttons of the map are up there too.
          top: ((box("guide") ?? box("search"))?.bottom ?? 80) + (routeCard ? 64 : 24),
          // Beside the column of map buttons, with room for half a marker.
          right: 84,
          bottom:
            !focusedSheet && !sheet
              ? 100
              : Math.max(sheet ? vh - sheet.top : 0, focusedSheet ? vh * 0.5 : vh * 0.15) + (routeCard ? 40 : 24),
          left: 40,
        };

  // Always leave a usable area; MapLibre refuses to fit into a negative box.
  if (vw - padding.left - padding.right < 160) {
    padding.left = Math.max(24, vw - padding.right - 160);
  }
  if (vh - padding.top - padding.bottom < 160) {
    padding.bottom = Math.max(24, vh - padding.top - 160);
  }
  return padding;
}
