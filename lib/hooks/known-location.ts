"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { GeoCoords } from "./useGeolocation";

let knownLocation: GeoCoords | null = null;
const listeners = new Set<() => void>();

function isValidCoords(coords: GeoCoords | null | undefined): coords is GeoCoords {
  if (!coords) return false;
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return false;
  if (coords.lat < -90 || coords.lat > 90 || coords.lng < -180 || coords.lng > 180) {
    return false;
  }
  if (coords.lat === 0 && coords.lng === 0) return false;
  return true;
}

/** Records a location already obtained elsewhere in the app (never requests permission). */
export function setKnownLocation(coords: GeoCoords | null): void {
  const next = isValidCoords(coords) ? { lat: coords.lat, lng: coords.lng } : null;
  if (
    knownLocation?.lat === next?.lat &&
    knownLocation?.lng === next?.lng
  ) {
    return;
  }
  knownLocation = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function readKnownLocation(): GeoCoords | null {
  return knownLocation;
}

export function readKnownLocationOnServer(): GeoCoords | null {
  return null;
}

export function subscribeKnownLocation(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Returns the user's location ONLY when already known in this session, or passively
 * when geolocation permission is already strictly "granted". Never triggers a prompt.
 */
export function usePassiveKnownLocation(): GeoCoords | null {
  const location = useSyncExternalStore(
    subscribeKnownLocation,
    readKnownLocation,
    readKnownLocationOnServer,
  );

  useEffect(() => {
    if (location) return;
    if (
      typeof navigator === "undefined" ||
      !("permissions" in navigator) ||
      typeof navigator.permissions?.query !== "function" ||
      !("geolocation" in navigator) ||
      typeof navigator.geolocation?.getCurrentPosition !== "function"
    ) {
      return;
    }

    let cancelled = false;
    navigator.permissions
      .query({ name: "geolocation" as PermissionName })
      .then((perm) => {
        if (cancelled || perm.state !== "granted" || readKnownLocation()) {
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (result) => {
            if (cancelled) return;
            setKnownLocation({
              lat: result.coords.latitude,
              lng: result.coords.longitude,
            });
          },
          () => {
            // Passive lookup: ignore errors silently.
          },
          {
            enableHighAccuracy: false,
            maximumAge: 5 * 60_000,
            timeout: 5_000,
          },
        );
      })
      .catch(() => {
        // Permissions API unsupported: do not call getCurrentPosition.
      });

    return () => {
      cancelled = true;
    };
  }, [location]);

  return location;
}
