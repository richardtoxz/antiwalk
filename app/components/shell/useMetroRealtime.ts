"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { normalizeMetroRealtime, type RawTrainArrival } from "@/lib/transport/metro-data";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import type { MetroRealtimeMode, SocketConnectionState } from "@/lib/transport/types";
import { transportSocketClient } from "@/lib/transport/websocket";

/**
 * Maintains ONE shared subscription to "metro:trains" on the transport websocket while the page is
 * visible. Switching stations or platforms updates a ref instead of re-subscribing or resetting the
 * realtime mode back to "probing".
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
  const [allMetroTrains, setAllMetroTrains] = useState<RawTrainArrival[]>([]);
  const [wsMode, setWsMode] = useState<MetroRealtimeMode>("probing");

  const watchdogRef = useRef<number | null>(null);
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
        setAllMetroTrains(normalizeMetroRealtime(data));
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

  const metroRealtimeMode: MetroRealtimeMode = visible ? wsMode : "probing";

  return {
    socketState,
    allMetroTrains,
    metroRealtimeMode,
  };
}
