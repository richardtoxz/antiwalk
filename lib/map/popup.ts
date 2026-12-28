import type { Popup } from "maplibre-gl";

/** The popup of MapLibre, set by Map.tsx: the library is large and loads after the rest of the interface. */
export let MapPopup: typeof Popup;

export function setPopupClass(value: typeof Popup) {
  MapPopup = value;
}
