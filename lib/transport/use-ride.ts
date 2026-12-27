"use client";

import { useEffect, useState } from "react";
import { BACKEND_BACK_EVENT } from "./connection.ts";
import { HttpError } from "./http.ts";
import { getRide, rideStreamUrl } from "./rides-api.ts";
import type { Ride, RideTrip } from "./rides.ts";
import { usePageVisible } from "./visibility.ts";

export type RideState =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "failed" }
  | { kind: "ready"; ride: Ride; trip: RideTrip };

const BASE_RETRY_MS = 3000;
const MAX_RETRY_MS = 30000;

export function isValidRidePayload(value: unknown): value is Ride {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  if (candidate.status !== "active" && candidate.status !== "ended") {
    return false;
  }
  if (
    typeof candidate.line !== "string" ||
    typeof candidate.vehicleId !== "string" ||
    typeof candidate.headsign !== "string" ||
    typeof candidate.routeName !== "string"
  ) {
    return false;
  }

  if (candidate.position !== null) {
    if (
      !candidate.position ||
      typeof candidate.position !== "object" ||
      Array.isArray(candidate.position)
    ) {
      return false;
    }
    const pos = candidate.position as Record<string, unknown>;
    if (
      typeof pos.lat !== "number" ||
      !Number.isFinite(pos.lat) ||
      typeof pos.lng !== "number" ||
      !Number.isFinite(pos.lng)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * A ride and its trip, kept up to date by the server's stream while the ride lasts. The
 * stream closes once the ride ends; a ride the server no longer knows is "missing".
 */
export function useRide(shareToken: string | null): RideState {
  const [state, setState] = useState<{ token: string | null; value: RideState }>({
    token: null,
    value: { kind: "loading" },
  });
  const visible = usePageVisible();

  useEffect(() => {
    if (!shareToken || !visible) return;

    let closed = false;
    let terminal = false;
    let loading = false;
    let attempt = 0;
    let source: EventSource | null = null;
    let loadController: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const clearRetry = () => {
      if (retryTimer !== undefined) {
        globalThis.clearTimeout(retryTimer);
        retryTimer = undefined;
      }
    };

    const closeSource = () => {
      if (source) {
        source.close();
        source = null;
      }
    };

    const abortLoad = () => {
      if (loadController) {
        loadController.abort();
        loadController = null;
      }
    };

    const scheduleLoad = () => {
      if (closed || terminal) return;
      clearRetry();
      const base = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** attempt);
      const jitter = Math.round(Math.random() * Math.min(1500, base * 0.25));
      attempt += 1;
      retryTimer = globalThis.setTimeout(() => {
        retryTimer = undefined;
        void load();
      }, base + jitter);
    };

    const connect = () => {
      if (closed || terminal || typeof EventSource === "undefined") return;
      closeSource();
      clearRetry();

      const stream = new EventSource(rideStreamUrl(shareToken));
      source = stream;

      stream.onopen = () => {
        if (closed || source !== stream) return;
        attempt = 0;
      };

      stream.onmessage = (event) => {
        if (closed || source !== stream) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!isValidRidePayload(parsed)) return;

        attempt = 0;
        const ride = parsed;
        setState((current) =>
          current.token === shareToken && current.value.kind === "ready"
            ? { token: shareToken, value: { ...current.value, ride } }
            : current
        );
        if (ride.status !== "active") {
          terminal = true;
          closeSource();
          clearRetry();
        }
      };

      stream.onerror = () => {
        if (closed || source !== stream || terminal) return;
        // A dropped connection is retried by the browser; a refused one stays closed, so
        // ask again later, which also tells a forgotten ride from a network failure.
        if (stream.readyState === EventSource.CLOSED) {
          closeSource();
          scheduleLoad();
        }
      };
    };

    const load = async () => {
      if (closed || terminal || loading) return;
      clearRetry();
      closeSource();
      abortLoad();

      loading = true;
      const controller = new AbortController();
      loadController = controller;

      try {
        const { ride, trip } = await getRide(shareToken, controller.signal);
        if (closed || controller.signal.aborted) return;

        attempt = 0;
        setState({ token: shareToken, value: { kind: "ready", ride, trip } });
        if (ride.status === "active") {
          connect();
        } else {
          terminal = true;
        }
      } catch (error) {
        if (closed || controller.signal.aborted) return;
        if (error instanceof HttpError && error.status === 404) {
          terminal = true;
          setState({ token: shareToken, value: { kind: "missing" } });
          return;
        }
        setState((current) =>
          current.token === shareToken && current.value.kind === "ready"
            ? current
            : { token: shareToken, value: { kind: "failed" } }
        );
        scheduleLoad();
      } finally {
        if (loadController === controller) {
          loadController = null;
        }
        loading = false;
      }
    };

    const handleReconnect = () => {
      if (closed || terminal) return;
      if (source && source.readyState === EventSource.OPEN) return;
      attempt = 0;
      void load();
    };

    window.addEventListener("online", handleReconnect);
    window.addEventListener(BACKEND_BACK_EVENT, handleReconnect);
    void load();

    return () => {
      closed = true;
      window.removeEventListener("online", handleReconnect);
      window.removeEventListener(BACKEND_BACK_EVENT, handleReconnect);
      closeSource();
      clearRetry();
      abortLoad();
    };
  }, [shareToken, visible]);

  return shareToken && state.token === shareToken
    ? state.value
    : { kind: "loading" };
}
