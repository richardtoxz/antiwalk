"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { sseTransportClient } from "./sse.ts";
import { getRouteVehicles } from "./bus.ts";
import { parseCrowding } from "./crowding.ts";
import { transportQueryKeys } from "./query-keys.ts";
import { usePageVisible } from "./visibility.ts";
import type { BusRouteDetailsResponse, BusVehicle } from "./types";

export type RealtimeBusVehicle = BusVehicle & {
  lineShortName: string;
  tripId: string;
};

export type BusDataStatus = "waiting" | "available" | "unavailable";

interface RouteRealtimeSnapshot {
  trips: Record<string, (BusVehicle & { tripId: string })[]>;
  status: BusDataStatus;
  updatedAt: string | null;
  receivedAt: number;
}

interface FallbackRouteState {
  data?: { routeId: number; total: number; vehicles: BusVehicle[] };
  hasError: boolean;
  dataUpdatedAt: number;
}

export type ParsedBusRealtimeEvent =
  | { kind: "status"; routeId: number; status: "available" | "unavailable" }
  | {
      kind: "vehicles";
      routeId: number;
      trips: Record<string, (BusVehicle & { tripId: string })[]>;
      updatedAt: string;
    };

function isValidVehiclePosition(value: unknown): value is BusVehicle {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const vehicle = value as { lat?: unknown; lng?: unknown };
  return (
    typeof vehicle.lat === "number" &&
    Number.isFinite(vehicle.lat) &&
    typeof vehicle.lng === "number" &&
    Number.isFinite(vehicle.lng)
  );
}

function sanitizeVehicleCrowding(vehicle: BusVehicle): BusVehicle {
  if (!Object.prototype.hasOwnProperty.call(vehicle, "crowding")) {
    return vehicle;
  }
  return {
    ...vehicle,
    crowding: parseCrowding((vehicle as { crowding?: unknown }).crowding),
  };
}

export function parseBusRealtimeMessage(
  raw: unknown
): ParsedBusRealtimeEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as {
    topic?: unknown;
    data?: unknown;
    identifier?: unknown;
    error?: unknown;
  };
  const topic = typeof payload.topic === "string" ? payload.topic : "";
  const routeId = topic.startsWith("mobilibus:")
    ? Number(topic.split(":")[2])
    : Number(payload.identifier);

  if (!Number.isSafeInteger(routeId) || routeId <= 0) {
    return null;
  }

  const data =
    payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : null;

  if (topic.startsWith("mobilibus:status:") || Boolean(payload.error)) {
    const status = data?.status === "available" ? "available" : "unavailable";
    return { kind: "status", routeId, status };
  }

  if (!data || !Array.isArray(data.vehicles)) {
    return null;
  }

  const trips: Record<string, (BusVehicle & { tripId: string })[]> = {};

  if (Array.isArray(data.trips)) {
    for (const rawGroup of data.trips) {
      if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) {
        continue;
      }
      const group = rawGroup as { tripId?: unknown; vehicles?: unknown };
      if (group.tripId == null || !Array.isArray(group.vehicles)) {
        continue;
      }
      const tripId = String(group.tripId);
      trips[tripId] = group.vehicles
        .filter(isValidVehiclePosition)
        .map((vehicle) => ({ ...sanitizeVehicleCrowding(vehicle), tripId }));
    }
  } else if (data.tripId != null) {
    const tripId = String(data.tripId);
    trips[tripId] = data.vehicles
      .filter(isValidVehiclePosition)
      .map((vehicle) => ({ ...sanitizeVehicleCrowding(vehicle), tripId }));
  } else {
    for (const rawVehicle of data.vehicles) {
      if (!isValidVehiclePosition(rawVehicle) || rawVehicle.tripId == null) {
        continue;
      }
      const tripId = String(rawVehicle.tripId);
      trips[tripId] ??= [];
      trips[tripId].push({ ...sanitizeVehicleCrowding(rawVehicle), tripId });
    }
  }

  const updatedAt =
    typeof data.timestamp === "string" && data.timestamp
      ? data.timestamp
      : new Date().toISOString();

  return { kind: "vehicles", routeId, trips, updatedAt };
}

export function useBusRealtimeData(
  selectedLines: string[],
  routeData: Record<string, BusRouteDetailsResponse>
) {
  const [sseByRoute, setSseByRoute] = useState<
    Record<number, RouteRealtimeSnapshot>
  >({});
  const [isFallback, setIsFallback] = useState(false);
  const visible = usePageVisible();

  const activeLineRoutes = useMemo(() => {
    const pairs: { line: string; routeId: number }[] = [];
    for (const line of selectedLines) {
      const routeId = routeData[line]?.route?.routeId;
      if (typeof routeId === "number" && Number.isSafeInteger(routeId) && routeId > 0) {
        pairs.push({ line, routeId });
      }
    }
    return pairs;
  }, [selectedLines, routeData]);

  const routeIdsKey = useMemo(() => {
    const unique = Array.from(new Set(activeLineRoutes.map((p) => p.routeId))).sort(
      (a, b) => a - b
    );
    return unique.join(",");
  }, [activeLineRoutes]);

  const uniqueRouteIds = useMemo(
    () => (routeIdsKey ? routeIdsKey.split(",").map(Number) : []),
    [routeIdsKey]
  );

  // Drop stale SSE snapshots for routes that are no longer selected or were overridden.
  const [prevRouteIdsKey, setPrevRouteIdsKey] = useState(routeIdsKey);
  if (prevRouteIdsKey !== routeIdsKey) {
    setPrevRouteIdsKey(routeIdsKey);
    const activeSet = new Set(uniqueRouteIds);
    setSseByRoute((prev) => {
      const entries = Object.entries(prev).filter(([id]) =>
        activeSet.has(Number(id))
      );
      return entries.length === Object.keys(prev).length
        ? prev
        : Object.fromEntries(entries);
    });
  }

  useEffect(() => sseTransportClient.onFallbackChange(setIsFallback), []);

  useEffect(() => {
    sseTransportClient.setMonitoredRoutes(visible ? uniqueRouteIds : []);
    return () => sseTransportClient.setMonitoredRoutes([]);
  }, [uniqueRouteIds, visible]);

  useEffect(() => {
    if (!visible || uniqueRouteIds.length === 0) return;

    const monitoredSet = new Set(uniqueRouteIds);
    return sseTransportClient.subscribe((raw) => {
      const parsed = parseBusRealtimeMessage(raw);
      if (!parsed || !monitoredSet.has(parsed.routeId)) return;

      if (parsed.kind === "status") {
        setSseByRoute((prev) => {
          const existing = prev[parsed.routeId];
          return {
            ...prev,
            [parsed.routeId]: {
              trips: existing?.trips ?? {},
              status: parsed.status,
              updatedAt: existing?.updatedAt ?? null,
              receivedAt: Date.now(),
            },
          };
        });
        return;
      }

      setSseByRoute((prev) => ({
        ...prev,
        [parsed.routeId]: {
          trips: parsed.trips,
          status: "available",
          updatedAt: parsed.updatedAt,
          receivedAt: Date.now(),
        },
      }));
    });
  }, [visible, uniqueRouteIds]);

  const fallbackByRoute = useQueries({
    queries: uniqueRouteIds.map((routeId) => ({
      queryKey: transportQueryKeys.bus.fallbackVehicles(routeId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getRouteVehicles(routeId, signal),
      enabled: visible && isFallback,
      refetchInterval: visible && isFallback ? 15000 : false,
      staleTime: 10000,
      retry: 1,
    })),
    combine: (results) => {
      const map: Record<number, FallbackRouteState> = {};
      uniqueRouteIds.forEach((routeId, index) => {
        const query = results[index];
        if (!query) return;
        map[routeId] = {
          data: query.data,
          hasError: Boolean(query.error),
          dataUpdatedAt: query.dataUpdatedAt,
        };
      });
      return map;
    },
  });

  const derived = useMemo(() => {
    const busVehiclesByTrip: Record<string, RealtimeBusVehicle[]> = {};
    const statusByLine: Record<string, BusDataStatus> = {};
    const updatesByLine: Record<string, string> = {};

    for (const { line, routeId } of activeLineRoutes) {
      const sseSnapshot = sseByRoute[routeId];
      const fallback = fallbackByRoute[routeId];

      if (isFallback && fallback?.hasError) {
        statusByLine[line] = "unavailable";
        if (sseSnapshot) {
          for (const [tripId, vehicles] of Object.entries(sseSnapshot.trips)) {
            busVehiclesByTrip[`${line}:${tripId}`] = vehicles.map((v) => ({
              ...v,
              tripId,
              lineShortName: line,
            }));
          }
          if (sseSnapshot.updatedAt) {
            updatesByLine[line] = sseSnapshot.updatedAt;
          }
        }
        continue;
      }

      const useFallbackData =
        Boolean(fallback?.data && Array.isArray(fallback.data.vehicles)) &&
        (isFallback ||
          !sseSnapshot ||
          (fallback?.dataUpdatedAt ?? 0) > sseSnapshot.receivedAt);

      if (useFallbackData && fallback?.data) {
        for (const rawVehicle of fallback.data.vehicles) {
          if (!isValidVehiclePosition(rawVehicle) || rawVehicle.tripId == null) {
            continue;
          }
          const tripId = String(rawVehicle.tripId);
          const key = `${line}:${tripId}`;
          busVehiclesByTrip[key] ??= [];
          busVehiclesByTrip[key].push({
            ...sanitizeVehicleCrowding(rawVehicle),
            tripId,
            lineShortName: line,
          });
        }
        statusByLine[line] = "available";
        if (fallback.dataUpdatedAt > 0) {
          updatesByLine[line] = new Date(fallback.dataUpdatedAt).toISOString();
        }
        continue;
      }

      if (sseSnapshot) {
        for (const [tripId, vehicles] of Object.entries(sseSnapshot.trips)) {
          busVehiclesByTrip[`${line}:${tripId}`] = vehicles.map((v) => ({
            ...v,
            tripId,
            lineShortName: line,
          }));
        }
        statusByLine[line] = sseSnapshot.status;
        if (sseSnapshot.updatedAt) {
          updatesByLine[line] = sseSnapshot.updatedAt;
        }
      }
    }

    return { busVehiclesByTrip, statusByLine, updatesByLine };
  }, [activeLineRoutes, sseByRoute, isFallback, fallbackByRoute]);

  return {
    busVehiclesByTrip: derived.busVehiclesByTrip,
    isFallback,
    statusByLine: derived.statusByLine,
    updatesByLine: derived.updatesByLine,
  };
}
