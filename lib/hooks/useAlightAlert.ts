"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  evaluateAlightStage,
  shouldTriggerAlightAlert,
  type AlightStage,
  type TriggeredAlightStage,
} from "../transport/alight-alert";
import { hasRidePush } from "../transport/push";
import type { Ride, RideTrip } from "../transport/rides";

export type NotificationPermissionState = NotificationPermission | "unsupported";

export interface UseAlightAlertResult {
  stage: AlightStage;
  alertStage: TriggeredAlightStage;
  stopsRemaining: number | null;
  alertMessage: string | null;
  permission: NotificationPermissionState;
  requestPermission: () => Promise<NotificationPermissionState>;
  wakeLockActive: boolean;
  dismissAlert: () => void;
}

const permissionListeners = new Set<() => void>();

function notifyPermissionListeners() {
  for (const listener of [...permissionListeners]) {
    listener();
  }
}

function subscribePermission(listener: () => void): () => void {
  permissionListeners.add(listener);
  return () => {
    permissionListeners.delete(listener);
  };
}

function getPermissionSnapshot(): NotificationPermissionState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

function getPermissionServerSnapshot(): NotificationPermissionState {
  return "unsupported";
}

function vibrationPatternForStage(stage: TriggeredAlightStage): number[] {
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reducedMotion) {
    return stage === "arrived" ? [150] : [100];
  }

  switch (stage) {
    case "arrived":
      return [240, 90, 240, 90, 280];
    case "next":
      return [180, 90, 180];
    case "approaching":
      return [120];
    default:
      return [];
  }
}

interface AlertBannerState {
  rideKey: string | null;
  stage: TriggeredAlightStage;
  message: string | null;
}

const EMPTY_BANNER: AlertBannerState = {
  rideKey: null,
  stage: "none",
  message: null,
};

/**
 * Connects an active ride with opt-in alight alerts (vibration, optional local Notification,
 * and optional Screen Wake Lock with strict visibilitychange & unmount cleanup).
 */
export function useAlightAlert(
  ride: Ride | null,
  enabled: boolean,
  trip?: RideTrip | null,
  shareToken?: string,
): UseAlightAlertResult {
  const permission = useSyncExternalStore(
    subscribePermission,
    getPermissionSnapshot,
    getPermissionServerSnapshot,
  );

  const rideKey =
    ride && ride.status === "active" && ride.alightStop
      ? `${ride.vehicleId}:${ride.alightStop.stopId}:${ride.createdAt}`
      : null;

  const evaluation = useMemo(
    () =>
      evaluateAlightStage(
        ride,
        ride?.remainingMeters ?? null,
        trip ? { stops: trip.stops, coordinates: trip.coordinates } : undefined,
      ),
    [ride, trip],
  );

  // Monotonic highest triggered stage per rideKey for stable banner rendering without GPS-jitter spam.
  const [bannerState, setBannerState] = useState<AlertBannerState>(EMPTY_BANNER);
  const [dismissedToken, setDismissedToken] = useState<string | null>(null);
  const [wakeLockHeld, setWakeLockHeld] = useState(false);

  const activeBanner =
    enabled && rideKey && bannerState.rideKey === rideKey ? bannerState : EMPTY_BANNER;

  if (!enabled && (bannerState.stage !== "none" || dismissedToken !== null)) {
    setBannerState(EMPTY_BANNER);
    setDismissedToken(null);
  } else if (
    enabled &&
    rideKey &&
    evaluation.message &&
    shouldTriggerAlightAlert(activeBanner.stage, evaluation.stage)
  ) {
    setBannerState({
      rideKey,
      stage: evaluation.stage as TriggeredAlightStage,
      message: evaluation.message,
    });
  }

  const effectiveBanner =
    enabled && rideKey && bannerState.rideKey === rideKey ? bannerState : EMPTY_BANNER;

  const currentBannerToken =
    rideKey && effectiveBanner.stage !== "none"
      ? `${rideKey}:${effectiveBanner.stage}`
      : null;

  const alertMessage =
    currentBannerToken && dismissedToken !== currentBannerToken
      ? effectiveBanner.message
      : null;

  const dismissAlert = useCallback(() => {
    if (currentBannerToken) {
      setDismissedToken(currentBannerToken);
    }
  }, [currentBannerToken]);

  const requestPermission = useCallback(async (): Promise<NotificationPermissionState> => {
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission === "granted" || Notification.permission === "denied") {
      notifyPermissionListeners();
      return Notification.permission;
    }
    try {
      const result = await Notification.requestPermission();
      notifyPermissionListeners();
      return result;
    } catch {
      return getPermissionSnapshot();
    }
  }, []);

  // Side-effect alerts (vibration + browser Notification) fire strictly once per monotonic stage.
  const triggeredSideEffectRef = useRef<{
    rideKey: string | null;
    stage: TriggeredAlightStage;
  }>({ rideKey: null, stage: "none" });

  useEffect(() => {
    if (!enabled || !rideKey) {
      triggeredSideEffectRef.current = { rideKey: null, stage: "none" };
      return;
    }

    if (triggeredSideEffectRef.current.rideKey !== rideKey) {
      triggeredSideEffectRef.current = { rideKey, stage: "none" };
    }

    if (!shouldTriggerAlightAlert(triggeredSideEffectRef.current.stage, evaluation.stage)) {
      return;
    }

    const nextStage = evaluation.stage as TriggeredAlightStage;
    triggeredSideEffectRef.current = { rideKey, stage: nextStage };

    // Keep the in-app banner, but let push own the system notification and
    // vibration, even if the passenger has opened their own shared link.
    if (hasRidePush(shareToken)) return;

    const pattern = vibrationPatternForStage(nextStage);
    if (pattern.length > 0 && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore blocked or unsupported vibration.
      }
    }

    if (
      evaluation.message &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification("Antiwalk — Aviso de desembarque", {
          body: evaluation.message,
          tag: `antiwalk-alight-${rideKey}`,
        });
      } catch {
        // Ignore browsers that restrict direct Notification construction.
      }
    }
  }, [enabled, rideKey, evaluation.stage, evaluation.message, shareToken]);

  // Optional Screen Wake Lock while GO Mode alert is active, released on hide and unmount.
  const shouldHoldWakeLock = enabled && Boolean(rideKey);

  useEffect(() => {
    if (!shouldHoldWakeLock) return;
    if (typeof navigator === "undefined" || !("wakeLock" in navigator) || !navigator.wakeLock) {
      return;
    }

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const onRelease = () => {
      sentinel = null;
      if (!cancelled) {
        setWakeLockHeld(false);
      }
    };

    const releaseWakeLock = async () => {
      const current = sentinel;
      sentinel = null;
      if (current) {
        current.removeEventListener("release", onRelease);
        try {
          await current.release();
        } catch {
          // Already released by the browser.
        }
      }
    };

    const acquireWakeLock = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (sentinel) return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (cancelled) {
          try {
            await next.release();
          } catch {
            // Ignore cleanup error.
          }
          return;
        }
        sentinel = next;
        next.addEventListener("release", onRelease);
        setWakeLockHeld(true);
      } catch {
        if (!cancelled) {
          setWakeLockHeld(false);
        }
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void acquireWakeLock();
      } else {
        void releaseWakeLock().finally(() => {
          if (!cancelled) {
            setWakeLockHeld(false);
          }
        });
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void acquireWakeLock();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void releaseWakeLock();
    };
  }, [shouldHoldWakeLock]);

  return {
    stage: evaluation.stage,
    alertStage: effectiveBanner.stage,
    stopsRemaining: evaluation.stopsRemaining,
    alertMessage,
    permission,
    requestPermission,
    wakeLockActive: shouldHoldWakeLock && wakeLockHeld,
    dismissAlert,
  };
}
