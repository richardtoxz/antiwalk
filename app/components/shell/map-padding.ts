export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Where one of the pieces over the map is. One card gives way to another but stays in the page: only what is on the screen counts. */
export function insetBox(root: ParentNode, name: string): DOMRect | undefined {
  return [...root.querySelectorAll<HTMLElement>(`[data-map-inset="${name}"]`)]
    .filter((element) => getComputedStyle(element).visibility !== "hidden")
    .map((element) => element.getBoundingClientRect())
    .find(({ height }) => height > 0);
}

export const topBarBottom = (root: ParentNode) => (insetBox(root, "guide") ?? insetBox(root, "search"))?.bottom ?? 80;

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
  const sheet = insetBox(root, "sheet");
  const sidebar = insetBox(root, "nav");
  // A phone on its side has no height to spare for the names under the places.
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
          top: topBarBottom(root) + 24,
          // Beside the column of map buttons, with room for half a marker and its name.
          right: 96,
          bottom:
            !focusedSheet && !sheet
              ? 100
              : Math.max(sheet ? vh - sheet.top : 0, focusedSheet ? vh * 0.5 : vh * 0.15) + (routeCard ? 40 : 24),
          // Beside the credit of the map, once it is only its icon.
          left: 64,
        };

  // Always leave a usable area; MapLibre refuses to fit into a negative box.
  if (vw - padding.left - padding.right < 160) {
    padding.left = Math.max(24, vw - padding.right - 160);
  }
  if (vh - padding.top - padding.bottom < 96) {
    padding.bottom = Math.max(24, vh - padding.top - 96);
  }
  return padding;
}

/** For what the buttons of the map do on phones, where a card covers the middle of it. Null without a card. */
export function paddingAroundCard(container: HTMLElement): MapPadding | null {
  const shell = container.closest<HTMLElement>("[data-map-room]");
  return shell && visibleMapPadding(false, shell);
}
