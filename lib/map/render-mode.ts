// How buses are drawn: "light" uses flat icons, "full" uses the 3D models.
// "auto" picks full only on devices that look able to keep it smooth, and
// drops to light for a bounded TTL if the map turns out to render too slowly.

export type BusRenderMode = "auto" | "light" | "full";

const MODE_KEY = "antiwalk-bus-mode";
const SLOW_KEY = "antiwalk-slow-3d";
export const SLOW_3D_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function readBusRenderMode(): BusRenderMode {
  try {
    const value = localStorage.getItem(MODE_KEY);
    return value === "light" || value === "full" ? value : "auto";
  } catch {
    return "auto";
  }
}

export function writeBusRenderMode(mode: BusRenderMode) {
  try {
    if (mode === "auto") localStorage.removeItem(MODE_KEY);
    else localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for the session.
  }
}

export function markSlow3D(now = Date.now()) {
  try {
    localStorage.setItem(SLOW_KEY, String(now));
  } catch {
    /* see writeBusRenderMode */
  }
}

export function clearSlow3D() {
  try {
    localStorage.removeItem(SLOW_KEY);
  } catch {
    /* see writeBusRenderMode */
  }
}

export function isMarkedSlow(now = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(SLOW_KEY);
    if (!raw) return false;
    const markedAt = Number(raw);
    // Treat legacy "1" values, corrupted numbers, and timestamps past TTL as expired.
    if (!Number.isFinite(markedAt) || markedAt <= 0 || now - markedAt >= SLOW_3D_TTL_MS) {
      clearSlow3D();
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface DeviceHints {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  connection?: { saveData?: boolean };
}

let webgl2Support: boolean | null = null;

/**
 * Probes WebGL2 availability once per page: each probe creates a WebGL context, and browsers
 * keep only about 16 alive, dropping the oldest one (the map's) when that limit is passed.
 */
export function supportsWebGL2(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (webgl2Support !== null) return webgl2Support;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    // Free the probe context right away instead of waiting for garbage collection.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    webgl2Support = Boolean(gl);
  } catch {
    webgl2Support = false;
  }
  return webgl2Support;
}

/** Resets cached WebGL2 probe state (intended for unit tests). */
export function resetRenderModeProbeCache(): void {
  webgl2Support = null;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Signals available before rendering anything. Browsers that do not report a value are not penalized.
 * Dynamic user preferences (prefers-reduced-motion, saveData) are checked live instead of frozen at init.
 */
export function deviceLooksCapable(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & DeviceHints;
  if (nav.connection?.saveData) return false;
  if (prefersReducedMotion()) return false;
  if (nav.deviceMemory !== undefined && nav.deviceMemory < 4) return false;
  if (nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency < 4) return false;
  return supportsWebGL2();
}

export function resolveUses3D(mode: BusRenderMode, now = Date.now()): boolean {
  if (mode === "light") return false;
  if (mode === "full") return supportsWebGL2();
  return !isMarkedSlow(now) && deviceLooksCapable();
}
