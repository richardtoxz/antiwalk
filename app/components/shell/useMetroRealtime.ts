"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAllMetroTrains } from "@/lib/transport/metro";
import {
  normalizeAllMetroTrainsHttp,
  normalizeMetroRealtime,
  type RawTrainArrival,
} from "@/lib/transport/metro-data";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import type { MetroRealtimeMode, SocketConnectionState } from "@/lib/transport/types";
import { transportSocketClient } from "@/lib/transport/websocket";

const HTTP_ALL_TRAINS_POLL_INTERVAL_MS = 30_000;

/**
 * Maintains ONE shared subscription to "metro:trains" on the transport websocket while the page is
 * visible. When the WebSocket is disconnected, transparently polls `GET /api/metro/trens/all` so
 * live metro trains remain visible on the map.
 */
export function useMetroRealtime({
  visible,
  selectedStationCode,
  effectivePlatform,
}: {
  visible: boolean;
  selectedStationCode: string | null;
  effectivePlatform: string | null;
}) {
  const queryClient = useQueryClient();
  const [socketState, setSocketState] = useState<SocketConnectionState>("idle");
  const [wsMetroTrains, setWsMetroTrains] = useState<RawTrainArrival[]>([]);
  const [wsMode, setWsMode] = useState<MetroRealtimeMode>("probing");

  const watchdogRef = useRef<number | null>(null);
  const readingsRef = useRef("");
  const activeTargetRef = useRef<{ stationCode: string | null; platform: string | null }>({
    stationCode: selectedStationCode,
    platform: effectivePlatform,
  });

  useEffect(() => {
    activeTargetRef.current = {
      stationCode: selectedStationCode,
      platform: effectivePlatform,
    };
  }, [selectedStationCode, effectivePlatform]);

  useEffect(() => {
    return transportSocketClient.onConnectionStateChange(setSocketState);
  }, []);

  useEffect(() => {
    const clearWatchdog = () => {
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
    };

    if (!visible) {
      clearWatchdog();
      return;
    }

    const scheduleFallbackToPolling = (waitMs: number) => {
      clearWatchdog();
      watchdogRef.current = window.setTimeout(() => {
        watchdogRef.current = null;
        setWsMode("polling");
      }, waitMs);
    };

    scheduleFallbackToPolling(15000);

    const handleMetroTrains = (payload: unknown) => {
      setWsMode("ws");
      scheduleFallbackToPolling(25000);

      const data = (payload as { data?: unknown } | null)?.data;
      if (Array.isArray(data)) {
        // Everybody gets the same readings again whenever somebody else opens the app.
        const readings = data.map((reading) => reading?.fetchedAt).join();
        if (readings === readingsRef.current) return;
        readingsRef.current = readings;
        setWsMetroTrains(normalizeMetroRealtime(data));
      }

      const { stationCode, platform } = activeTargetRef.current;
      if (stationCode && platform) {
        void queryClient.invalidateQueries({
          queryKey: transportQueryKeys.metro.trains(stationCode, platform),
        });
      }
    };

    transportSocketClient.subscribe("metro:trains", handleMetroTrains);

    return () => {
      transportSocketClient.unsubscribe("metro:trains", handleMetroTrains);
      clearWatchdog();
    };
  }, [visible, queryClient]);

  // Left open in the background, the app can come back on another day, when the metro has other hours.
  useEffect(() => {
    if (visible) void queryClient.refetchQueries({ queryKey: transportQueryKeys.metro.schedule(), stale: true });
  }, [visible, queryClient]);

  // Global HTTP fallback when WebSocket is disconnected (or silent past watchdog) and tab is visible.
  const shouldPollAllTrains =
    visible && (socketState !== "open" || wsMode === "polling");
  const httpAllTrainsQuery = useQuery({
    queryKey: transportQueryKeys.metro.allTrains(),
    queryFn: async ({ signal }) => {
      const payload = await getAllMetroTrains(signal);
      return normalizeAllMetroTrainsHttp(payload, new Date().toISOString());
    },
    enabled: shouldPollAllTrains,
    staleTime: 15_000,
    refetchInterval: shouldPollAllTrains ? HTTP_ALL_TRAINS_POLL_INTERVAL_MS : false,
    retry: 1,
  });

  const allMetroTrains = useMemo<RawTrainArrival[]>(() => {
    if (socketState === "open" && wsMode === "ws") {
      return wsMetroTrains;
    }
    if (httpAllTrainsQuery.data && httpAllTrainsQuery.data.length > 0) {
      return httpAllTrainsQuery.data;
    }
    return wsMetroTrains;
  }, [socketState, wsMode, wsMetroTrains, httpAllTrainsQuery.data]);

  const metroRealtimeMode: MetroRealtimeMode = !visible
    ? "probing"
    : wsMode === "ws" && socketState === "open"
      ? "ws"
      : socketState !== "open" && httpAllTrainsQuery.data !== undefined
        ? "polling"
        : wsMode;

  return {
    socketState,
    allMetroTrains,
    metroRealtimeMode,
  };
}
