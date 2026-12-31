"use client";

import { useEffect, useRef, useCallback } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 looks for its worker next to its own module file, which no longer
// holds once the bundler moves that file. Bundle the worker and point to it.
import bundledWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

// In development the worker is served untouched by the maplibre-worker-dev plugin (vite.config.ts),
// because Vite's dev transform adds code that needs a document. Builds use the bundled worker.
const maplibreWorkerUrl = import.meta.env.DEV ? "/__maplibre/maplibre-gl-worker.mjs" : bundledWorkerUrl;
import { PMTiles, Protocol } from "pmtiles";
import { CachedSource, createIndexedDbByteStore, type ByteStore } from "@/lib/map/cached-source";
import { buildMapStyle, mapTilesAbsoluteUrl } from "@/lib/map/style";
import { BUS_ICON_PREFIX, drawBusIcon } from "@/lib/map/bus-icon";
import { setPopupClass } from "@/lib/map/popup";
import { LocateControl } from "./shell/locate-control";
import { paddingAroundCard } from "./shell/map-padding";
import { useTheme } from "./ThemeProvider";

setPopupClass(maplibregl.Popup);

/** The credit may close by itself after this long in view: https://osmfoundation.org/wiki/Licence/Attribution_Guidelines */
const CREDIT_SECONDS = 5;

/** On phones, leaves only the icon of the credit once its text was in view for long enough. */
function closeCreditOnceSeen(container: HTMLElement): () => void {
  let seen = 0;
  const timer = setInterval(() => {
    const credit = container.querySelector(".maplibregl-compact-show");
    const text = credit?.querySelector(".maplibregl-ctrl-attrib-inner");
    if (!credit || !text?.childNodes.length || document.hidden || window.innerWidth >= 768) return;
    // Someone is on its links with the keyboard or a screen reader.
    if (credit.contains(document.activeElement)) return;
    const { x, y, width, height } = text.getBoundingClientRect();
    if (!credit.contains(document.elementFromPoint(x + width / 2, y + height / 2))) return;
    if (++seen < CREDIT_SECONDS) return;
    clearInterval(timer);
    credit.classList.remove("maplibregl-compact-show");
    credit.removeAttribute("open");
  }, 1000);
  return () => clearInterval(timer);
}

// Lets MapLibre read tiles straight from a PMTiles archive with range requests.
let registeredPmtilesUrl: string | null = null;

function unregisterPmtiles() {
  if (!registeredPmtilesUrl) return;
  maplibregl.removeProtocol("pmtiles");
  registeredPmtilesUrl = null;
}

function registerPmtiles() {
  const url = mapTilesAbsoluteUrl();
  if (registeredPmtilesUrl === url) return;
  unregisterPmtiles();
  const protocol = new Protocol();
  // Map areas already seen are kept on the device, so the map still draws without a connection.
  const storeReady = createIndexedDbByteStore().catch(() => null);
  const store: ByteStore = {
    get: async (key) => (await storeReady)?.get(key),
    set: async (key, value) => { await (await storeReady)?.set(key, value); },
    clear: async () => { await (await storeReady)?.clear(); },
  };
  protocol.add(new PMTiles(new CachedSource(url, store)));
  maplibregl.addProtocol("pmtiles", protocol.tile);
  registeredPmtilesUrl = url;
}

const hmr = (import.meta as ImportMeta & { hot?: { dispose(callback: () => void): void } }).hot;
if (hmr) {
  hmr.dispose(() => {
    unregisterPmtiles();
  });
}

interface MapProps {
  onMapReady?: (map: maplibregl.Map) => void;
  onMapDestroy?: () => void;
}

export default function Map({ onMapReady, onMapDestroy }: MapProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const { resolvedTheme } = useTheme();
  const themeRef = useRef(resolvedTheme);
  const readyRef = useRef(onMapReady);
  const destroyRef = useRef(onMapDestroy);

  useEffect(() => {
    themeRef.current = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    readyRef.current = onMapReady;
  }, [onMapReady]);

  useEffect(() => {
    destroyRef.current = onMapDestroy;
  }, [onMapDestroy]);

  const currentThemeRef = useRef(resolvedTheme);

  const initializeMap = useCallback(() => {
    if (map.current || !mapContainer.current) return;

    registerPmtiles();
    const initialStyle = buildMapStyle(themeRef.current);
    currentThemeRef.current = themeRef.current;

    maplibregl.setWorkerUrl(maplibreWorkerUrl);

    const options: maplibregl.MapOptions = {
      container: mapContainer.current,
      style: initialStyle,
      center: [-47.8822, -15.7942],
      zoom: 12,
      maxZoom: 18,
      // The tiles cover -48.34,-16.16 to -47.28,-15.43. The room around them, larger to the
      // south, lets a line in Gama or Santa Maria fit above the bottom sheet on phones.
      maxBounds: [
        [-48.55, -16.9],
        [-47.08, -15.2],
      ],
      locale: {
        "AttributionControl.ToggleAttribution": "Mostrar ou ocultar créditos do mapa",
        "GeolocateControl.FindMyLocation": "Mostrar minha localização",
        "GeolocateControl.LocationNotAvailable": "Localização indisponível",
        "Map.Title": "Mapa",
        "Marker.Title": "Marcador do mapa",
        "NavigationControl.ZoomIn": "Aproximar",
        "NavigationControl.ZoomOut": "Afastar",
        "Popup.Close": "Fechar",
      },
      pitchWithRotate: true,
      touchPitch: false,
      dragRotate: false,
      touchZoomRotate: true,
      attributionControl: false,
    };
    try {
      map.current = new maplibregl.Map(options);
    } catch {
      // No WebGL2 on this device: search, times and routes still work.
      mapContainer.current.textContent = "O mapa não funciona neste navegador. A busca, os horários e as rotas continuam disponíveis.";
      mapContainer.current.classList.add("flex", "items-center", "justify-center", "p-8", "text-center", "text-sm");
      return;
    }

    // Development-only handle for inspecting the map from the browser console.
    if (import.meta.env.DEV) {
      (window as unknown as { __antiwalkMap?: maplibregl.Map }).__antiwalkMap = map.current;
    }

    // The buttons zoom on what is in view, and not on what is under the card.
    const instance = map.current;
    const inView = () => {
      const padding = paddingAroundCard(instance.getContainer());
      if (!padding) return {};
      const { clientWidth, clientHeight } = instance.getContainer();
      const { top, right, bottom, left } = padding;
      return { around: instance.unproject([(left + clientWidth - right) / 2, (top + clientHeight - bottom) / 2]) };
    };
    const zoomIn = instance.zoomIn.bind(instance);
    const zoomOut = instance.zoomOut.bind(instance);
    instance.zoomIn = (options, eventData) => zoomIn({ ...inView(), ...options }, eventData);
    instance.zoomOut = (options, eventData) => zoomOut({ ...inView(), ...options }, eventData);

    map.current.setMissingStyleImageResolver((id) => {
      if (!map.current || map.current.hasImage(id)) {
        return;
      }

      if (id.startsWith(BUS_ICON_PREFIX)) {
        const icon = drawBusIcon(id.slice(BUS_ICON_PREFIX.length));
        if (icon) {
          map.current.addImage(id, { width: icon.width, height: icon.height, data: icon.data }, { pixelRatio: icon.pixelRatio });
          return;
        }
      }

      const size = 2;
      const transparentPixelData = new Uint8Array(size * size * 4);
      map.current.addImage(id, {
        width: size,
        height: size,
        data: transparentPixelData,
      });
    });

    // Add navigation controls for accessibility
    map.current.addControl(
      new maplibregl.NavigationControl({
        showCompass: false,
        visualizePitch: false,
      }),
      "bottom-right",
    );

    // Add geolocation control
    map.current.addControl(
      new LocateControl({
        positionOptions: {
          enableHighAccuracy: true,
          // The place already known answers at once, and the GPS corrects it.
          maximumAge: 30_000,
          timeout: 10_000,
        },
        trackUserLocation: true,
        fitBoundsOptions: {
          maxZoom: 15,
          get padding() {
            return paddingAroundCard(instance.getContainer()) ?? 0;
          },
        },
      }),
      "bottom-right",
    );

    // Attribution control in a better position
    map.current.addControl(
      new maplibregl.AttributionControl({
        compact: true,
      }),
      "bottom-left",
    );

    map.current.on("load", () => {
      if (readyRef.current && map.current) {
        readyRef.current(map.current);
      }
    });
  }, []);

  useEffect(() => {
    initializeMap();
    const stopCredit = mapContainer.current && closeCreditOnceSeen(mapContainer.current);

    return () => {
      stopCredit?.();
      const instance = map.current;
      map.current = null;
      if (import.meta.env.DEV) {
        const debugWindow = window as unknown as { __antiwalkMap?: maplibregl.Map };
        if (debugWindow.__antiwalkMap === instance) debugWindow.__antiwalkMap = undefined;
      }
      try {
        instance?.remove();
      } finally {
        destroyRef.current?.();
      }
    };
  }, [initializeMap]);

  // Watch for theme changes and update map style
  useEffect(() => {
    if (map.current) {
      if (resolvedTheme !== currentThemeRef.current) {
        currentThemeRef.current = resolvedTheme;
        map.current.setStyle(buildMapStyle(resolvedTheme));
      }
    }
  }, [resolvedTheme]);

  return (
    <div
      ref={mapContainer}
      className="w-full h-full min-h-dvh"
      role="application"
      aria-label="Mapa interativo de transporte público"
    />
  );
}
