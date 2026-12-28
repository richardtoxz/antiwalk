"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  dismissAlertId,
  getServiceAlerts,
  parseServiceAlertsWsMessage,
  readDismissedAlertIds,
  readDismissedAlertIdsOnServer,
  subscribeDismissedAlerts,
  type ServiceAlert,
  type ServiceAlertsResponse,
} from "./alerts.ts";
import { HttpError } from "./http.ts";
import { transportQueryKeys } from "./query-keys.ts";
import type { SocketConnectionState } from "./types";
import { usePageVisible } from "./visibility.ts";
import { transportSocketClient } from "./websocket.ts";

const HTTP_ALERTS_STALE_MS = 60_000;
const HTTP_ALERTS_POLL_MS = 90_000;
const WS_ALERTS_GRACE_MS = 6_000;
const EMPTY_ALERTS: ServiceAlert[] = [];

interface SharedAlertsWsSnapshot {
  socketState: SocketConnectionState;
  wsData: ServiceAlertsResponse | null;
  wsUpdatedAt: number;
  wsTimedOut: boolean;
}

let wsSnapshot: SharedAlertsWsSnapshot = {
  socketState: "idle",
  wsData: null,
  wsUpdatedAt: 0,
  wsTimedOut: false,
};

const wsStoreListeners = new Set<() => void>();
let activeVisibleConsumers = 0;
let unsubSocketState: (() => void) | null = null;
let graceTimer: ReturnType<typeof setTimeout> | null = null;

function notifyWsListeners() {
  for (const listener of [...wsStoreListeners]) {
    listener();
  }
}

function clearGraceTimer() {
  if (graceTimer !== null) {
    globalThis.clearTimeout(graceTimer);
    graceTimer = null;
  }
}

function scheduleGraceTimer() {
  clearGraceTimer();
  if (wsSnapshot.wsData !== null || activeVisibleConsumers === 0) return;
  graceTimer = globalThis.setTimeout(() => {
    graceTimer = null;
    if (wsSnapshot.wsData === null && !wsSnapshot.wsTimedOut) {
      wsSnapshot = { ...wsSnapshot, wsTimedOut: true };
      notifyWsListeners();
    }
  }, WS_ALERTS_GRACE_MS);
}

const handleWsAlertsMessage = (raw: unknown) => {
  const parsed = parseServiceAlertsWsMessage(raw);
  if (!parsed) return;
  clearGraceTimer();
  wsSnapshot = {
    ...wsSnapshot,
    wsData: parsed,
    wsUpdatedAt: Date.now(),
    wsTimedOut: false,
  };
  notifyWsListeners();
};

function retainSharedWsSubscription() {
  activeVisibleConsumers += 1;
  if (activeVisibleConsumers > 1) return;

  unsubSocketState = transportSocketClient.onConnectionStateChange((nextState) => {
    const prev = wsSnapshot;
    if (prev.socketState === nextState) return;
    wsSnapshot = { ...prev, socketState: nextState };
    if (nextState === "open" && wsSnapshot.wsData === null) {
      scheduleGraceTimer();
    }
    notifyWsListeners();
  });

  transportSocketClient.subscribe("service:alerts", handleWsAlertsMessage);
  scheduleGraceTimer();
}

function releaseSharedWsSubscription() {
  activeVisibleConsumers = Math.max(0, activeVisibleConsumers - 1);
  if (activeVisibleConsumers > 0) return;

  clearGraceTimer();
  transportSocketClient.unsubscribe("service:alerts", handleWsAlertsMessage);
  unsubSocketState?.();
  unsubSocketState = null;
}

function subscribeSharedWs(listener: () => void): () => void {
  wsStoreListeners.add(listener);
  return () => {
    wsStoreListeners.delete(listener);
  };
}

function getSharedWsSnapshot(): SharedAlertsWsSnapshot {
  return wsSnapshot;
}

const SERVER_WS_SNAPSHOT: SharedAlertsWsSnapshot = {
  socketState: "idle",
  wsData: null,
  wsUpdatedAt: 0,
  wsTimedOut: false,
};

function getServerWsSnapshot(): SharedAlertsWsSnapshot {
  return SERVER_WS_SNAPSHOT;
}

/**
 * Shared service alerts hook:
 * - Prefers the `service:alerts` WebSocket topic on the existing transport socket while visible.
 * - Falls back to `GET /alerts` (throttled to >= 60 s, 90 s poll interval, paused when hidden)
 *   only when the WebSocket is unavailable or silent past the grace window.
 * - Degrades silently on 404 / 503 / network errors.
 */
export function useServiceAlerts() {
  const visible = usePageVisible();
  const ws = useSyncExternalStore(
    subscribeSharedWs,
    getSharedWsSnapshot,
    getServerWsSnapshot,
  );
  const dismissedIds = useSyncExternalStore(
    subscribeDismissedAlerts,
    readDismissedAlertIds,
    readDismissedAlertIdsOnServer,
  );

  useEffect(() => {
    if (!visible) return;
    retainSharedWsSubscription();
    return () => releaseSharedWsSubscription();
  }, [visible]);

  const wsHealthyAndDelivering =
    ws.socketState === "open" && ws.wsData !== null;
  const shouldUseHttpFallback =
    visible &&
    !wsHealthyAndDelivering &&
    (ws.socketState === "error" ||
      ws.socketState === "closed" ||
      ws.socketState === "reconnecting" ||
      ws.wsTimedOut);

  const httpQuery = useQuery({
    queryKey: transportQueryKeys.alerts.all(),
    queryFn: ({ signal }) => getServiceAlerts(undefined, signal),
    enabled: shouldUseHttpFallback,
    staleTime: HTTP_ALERTS_STALE_MS,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    refetchInterval: (query) => {
      if (!shouldUseHttpFallback) return false;
      if (
        query.state.error instanceof HttpError &&
        query.state.error.status === 404
      ) {
        return false;
      }
      return HTTP_ALERTS_POLL_MS;
    },
  });

  const activePayload =
    ws.wsData && ws.wsUpdatedAt >= httpQuery.dataUpdatedAt
      ? ws.wsData
      : (httpQuery.data ?? ws.wsData);

  const dismissAlert = useCallback((id: string) => {
    dismissAlertId(id);
  }, []);

  return {
    alerts: activePayload?.alerts ?? EMPTY_ALERTS,
    sources: activePayload?.sources ?? null,
    dismissedIds,
    dismissAlert,
  };
}
