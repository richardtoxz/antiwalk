"use client";

import { useEffect, useState } from "react";
import { walkMetersLeft } from "../navigation/walk-progress.ts";
import type { JourneyLeg } from "../transport/journeys.ts";
import { usePageVisible } from "../transport/visibility.ts";

// A fix from the phone network can be off by whole blocks.
const MAX_ERROR_METERS = 100;

/** Where the passenger is, followed while `active` and only when already allowed or `asked` for. */
export function useOwnPosition(active: boolean, asked: boolean) {
  const visible = usePageVisible();
  const [permission, setPermission] = useState<PermissionState | "unknown">("unknown");
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const following = active && visible && permission !== "denied" && (asked || permission === "granted");

  useEffect(() => {
    if (!active) return;
    let status: PermissionStatus | undefined;
    let cancelled = false;
    const update = () => {
      if (!cancelled && status) setPermission(status.state);
    };
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((result) => {
        status = result;
        update();
        status.addEventListener?.("change", update);
      })
      .catch(() => {
        // Without this API, the passenger can still ask for it.
      });
    return () => {
      cancelled = true;
      status?.removeEventListener?.("change", update);
    };
  }, [active]);

  useEffect(() => {
    if (!following || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (coords.accuracy <= MAX_ERROR_METERS) setPosition({ lat: coords.latitude, lng: coords.longitude });
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) setPermission("denied");
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      setPosition(null);
    };
  }, [following]);

  return { position, permission };
}

/**
 * The distance left on a walk by the GPS, or null while it is not known. Location is only read
 * right away when already allowed, or when the journey was planned from it: otherwise `follow` asks for it.
 */
export function useWalkRemaining(leg: JourneyLeg | null, fromHere = false) {
  const [asked, setAsked] = useState(false);
  const walking = leg !== null;
  const { position, permission } = useOwnPosition(walking, asked || fromHere);

  return {
    meters: leg && position ? walkMetersLeft(leg, position) : null,
    canFollow: walking && !asked && !fromHere && (permission === "prompt" || permission === "unknown"),
    follow: () => setAsked(true),
  };
}
