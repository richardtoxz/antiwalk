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
  const sheet = root.querySelector<HTMLElement>('[data-map-inset="sheet"]')?.getBoundingClientRect();
  const sidebar = root.querySelector<HTMLElement>('[data-map-inset="nav"]')?.getBoundingClientRect();
  const search = root.querySelector<HTMLElement>('[data-map-inset="search"]')?.getBoundingClientRect();
  const guide = root.querySelector<HTMLElement>('[data-map-inset="guide"]')?.getBoundingClientRect();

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
          // A hidden card still answers, with an empty box.
          top: ([guide, search].find((box) => box?.height)?.bottom ?? 80) + 24,
          right: 40,
          bottom:
            !focusedSheet && (!sheet || sheet.height === 0)
              ? 100
              : Math.max(sheet ? vh - sheet.top : 0, focusedSheet ? vh * 0.5 : vh * 0.15) + 24,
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
