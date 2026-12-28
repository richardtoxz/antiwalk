"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ROUTE_DETAILS_TTL_MS,
  getBusLines,
  getLineRoutes,
  getRouteDetails,
  routeDetailsCacheKey,
  startRouteMonitoring,
} from "./bus.ts";
import { readCacheEntry, writeCacheEntry } from "./cache.ts";
import { getVehicleCrowding, isValidCrowdingVehicleId } from "./crowding.ts";
import { getStopInfrastructure } from "./infrastructure.ts";
import { HttpError, fetchJson } from "./http.ts";
import { getWebPush } from "./push.ts";
import { BACKEND_BACK_EVENT } from "./connection.ts";
import { isUsableRouteCache } from "./quality.ts";
import { transportQueryKeys } from "./query-keys.ts";
import { usePageVisible } from "./visibility.ts";
import type { BusRouteDetailsResponse } from "./types";
import {
  getMetroSchedule,
  getMetroStations,
  getMetroTrainsByPlatform,
} from "./metro.ts";

export function useWebPush(enabled = true) {
  const query = useQuery({
    queryKey: ["push", "public-key"],
    queryFn: ({ signal }) => getWebPush(signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return enabled && !query.error ? query.data ?? null : null;
}

/**
 * Reads cached crowding for a vehicle, optionally fetching GET /vehicles/:vehicleId/crowding
 * for a single focused vehicle (e.g. active shared ride) when live stream data isn't available.
 * When `fetchFromApi` is false, this subscribes to local POST updates without making network requests.
 */
export function useVehicleCrowdingQuery(
  vehicleId: string | null | undefined,
  fetchFromApi = false,
) {
  const visible = usePageVisible();
  const validId =
    typeof vehicleId === "string" && isValidCrowdingVehicleId(vehicleId)
      ? vehicleId
      : "";
  const query = useQuery({
    queryKey: transportQueryKeys.bus.crowding(validId),
    queryFn: ({ signal }) => getVehicleCrowding(validId, signal),
    enabled: Boolean(validId) && fetchFromApi && visible,
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return query.error ? null : (query.data ?? null);
}

/**
 * Fetches stop shelter/bench metadata once per session (respecting API daily quota).
 * Degrades silently to null on error or missing fields.
 */
export function useStopInfrastructureQuery(stopId: number | null | undefined) {
  const validStopId =
    typeof stopId === "number" && Number.isSafeInteger(stopId) && stopId > 0
      ? stopId
      : 0;
  const query = useQuery({
    queryKey: transportQueryKeys.bus.stopInfrastructure(validStopId),
    queryFn: ({ signal }) => getStopInfrastructure(validStopId, signal),
    enabled: validStopId > 0,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    retry: false,
  });
  return query.error ? null : (query.data ?? null);
}

export function useMetroStationsQuery() {
  return useQuery({
    queryKey: transportQueryKeys.metro.stations(),
    queryFn: ({ signal }) => getMetroStations(signal),
    staleTime: 24 * 60 * 60 * 1000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
  });
}

export function useMetroScheduleQuery() {
  return useQuery({
    queryKey: transportQueryKeys.metro.schedule(),
    queryFn: ({ signal }) => getMetroSchedule(signal),
    staleTime: 5 * 60 * 1000,
  });
}

export function useMetroTrainsQuery(
  stationCode?: string,
  platform?: string,
  refetchInterval: number | false = false
) {
  return useQuery({
    queryKey: transportQueryKeys.metro.trains(stationCode, platform),
    queryFn: ({ signal }) =>
      getMetroTrainsByPlatform(stationCode!, platform!, signal),
    enabled: Boolean(stationCode && platform),
    staleTime: 5000,
    refetchInterval,
  });
}

export function useBusLinesQuery() {
  return useQuery({
    queryKey: transportQueryKeys.bus.lines(),
    queryFn: ({ signal }) => getBusLines(signal),
    staleTime: 24 * 60 * 60 * 1000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
  });
}

export function useLineRoutesQuery(line?: string) {
  return useQuery({
    queryKey: transportQueryKeys.bus.lineRoutes(line),
    queryFn: ({ signal }) => getLineRoutes(line!, signal),
    enabled: Boolean(line),
    staleTime: 24 * 60 * 60 * 1000,
  });
}

export function useRouteDetailsQuery(routeId?: number) {
  return useQuery({
    queryKey: transportQueryKeys.bus.route(routeId),
    queryFn: ({ signal }) => getRouteDetails(routeId!, signal),
    enabled: typeof routeId === "number",
    staleTime: 24 * 60 * 60 * 1000,
  });
}

export function useStartRouteMonitorMutation() {
  return useMutation({
    mutationFn: (routeId: number) => startRouteMonitoring(routeId),
  });
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.status === 0) {
      return "Sem conexão com o servidor. Tentando de novo automaticamente.";
    }
    if (error.status === 404) {
      return "Não encontramos dados para esta consulta.";
    }

    if (error.status === 408) {
      return "A requisição demorou demais. Tente novamente.";
    }

    if (error.status === 503) {
      return "Os dados de transporte estão temporariamente indisponíveis. Tentaremos novamente.";
    }
    return "Não foi possível consultar os dados agora.";
  }

  if (error instanceof TypeError) {
    return "Sem conexão com o servidor. Tentando de novo automaticamente.";
  }

  return "Não foi possível consultar os dados agora.";
}

export { useBusRealtimeData } from "./realtime.ts";

function pruneRecordByRouteIds<T>(
  record: Record<number, T>,
  activeSet: Set<number>
): Record<number, T> {
  const entries = Object.entries(record);
  const kept = entries.filter(([id]) => activeSet.has(Number(id)));
  if (kept.length === entries.length) {
    return record;
  }
  return Object.fromEntries(kept) as Record<number, T>;
}

const RECONNECT_RETRY_COOLDOWN_MS = 1500;

export function useActiveRoutesDetailsSWR(activeRouteIds: number[]) {
  const [routesData, setRoutesData] = useState<
    Record<number, BusRouteDetailsResponse>
  >({});
  const [staleRoutes, setStaleRoutes] = useState<Record<number, boolean>>({});
  const [loadingRoutes, setLoadingRoutes] = useState<Record<number, boolean>>(
    {}
  );
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [revision, setRevision] = useState(0);
  const visible = usePageVisible();

  const mountedRef = useRef(true);
  const controllersRef = useRef<Map<number, AbortController>>(new Map());
  const fetchedRevisionRef = useRef<Map<number, number>>(new Map());
  const lastAutoRetryRef = useRef(0);

  const idsKey = useMemo(() => {
    const unique = new Set<number>();
    for (const id of activeRouteIds) {
      if (Number.isSafeInteger(id) && id > 0) {
        unique.add(id);
      }
    }
    return Array.from(unique)
      .sort((a, b) => a - b)
      .join(",");
  }, [activeRouteIds]);

  const normalizedIds = useMemo(
    () => (idsKey ? idsKey.split(",").map(Number) : []),
    [idsKey]
  );

  // Prune removed routes from all state maps without synchronous setState in useEffect.
  const [prevIdsKey, setPrevIdsKey] = useState(idsKey);
  if (prevIdsKey !== idsKey) {
    setPrevIdsKey(idsKey);
    const activeSet = new Set(normalizedIds);
    setRoutesData((prev) => pruneRecordByRouteIds(prev, activeSet));
    setStaleRoutes((prev) => pruneRecordByRouteIds(prev, activeSet));
    setLoadingRoutes((prev) => pruneRecordByRouteIds(prev, activeSet));
    setErrors((prev) => pruneRecordByRouteIds(prev, activeSet));
  }

  const retry = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleReconnect = () => {
      const now = Date.now();
      if (now - lastAutoRetryRef.current < RECONNECT_RETRY_COOLDOWN_MS) {
        return;
      }
      lastAutoRetryRef.current = now;
      setRevision((value) => value + 1);
    };
    window.addEventListener("online", handleReconnect);
    window.addEventListener(BACKEND_BACK_EVENT, handleReconnect);
    return () => {
      window.removeEventListener("online", handleReconnect);
      window.removeEventListener(BACKEND_BACK_EVENT, handleReconnect);
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const controllers = controllersRef.current;
    const fetched = fetchedRevisionRef.current;
    return () => {
      mountedRef.current = false;
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      fetched.clear();
    };
  }, []);

  useEffect(() => {
    const activeSet = new Set(normalizedIds);

    // Abort and forget any route that was removed.
    for (const [routeId, controller] of [...controllersRef.current.entries()]) {
      if (!activeSet.has(routeId)) {
        controller.abort();
        controllersRef.current.delete(routeId);
      }
    }
    for (const routeId of [...fetchedRevisionRef.current.keys()]) {
      if (!activeSet.has(routeId)) {
        fetchedRevisionRef.current.delete(routeId);
      }
    }

    if (!visible) {
      // Cancel in-flight fetches when tab hides and allow them to resume once visible again.
      for (const [routeId, controller] of [...controllersRef.current.entries()]) {
        controller.abort();
        controllersRef.current.delete(routeId);
        fetchedRevisionRef.current.delete(routeId);
      }
      return;
    }

    const loadRoute = async (
      routeId: number,
      targetRevision: number,
      controller: AbortController
    ) => {
      const isStaleRun = () =>
        controller.signal.aborted ||
        !mountedRef.current ||
        controllersRef.current.get(routeId) !== controller;

      const cacheKey = routeDetailsCacheKey(routeId);
      let cachedData: BusRouteDetailsResponse | null = null;

      await Promise.resolve();
      if (isStaleRun()) return;

      setLoadingRoutes((prev) =>
        prev[routeId] === true ? prev : { ...prev, [routeId]: true }
      );

      // 1. Load from unified cache instantly
      try {
        const entry = await readCacheEntry<BusRouteDetailsResponse>(cacheKey);
        if (isStaleRun()) return;
        if (entry && isUsableRouteCache(entry)) {
          cachedData = entry.data;
          setRoutesData((prev) => ({ ...prev, [routeId]: cachedData! }));
          setStaleRoutes((prev) => ({ ...prev, [routeId]: true }));
          setLoadingRoutes((prev) => ({ ...prev, [routeId]: false }));
        }
      } catch {
        if (isStaleRun()) return;
      }

      if (isStaleRun()) return;

      // 2. Fetch fresh data from network in background
      try {
        const freshData = await fetchJson<BusRouteDetailsResponse>(
          `/routes/${routeId}`,
          { timeoutMs: 20000, signal: controller.signal }
        );
        if (isStaleRun()) return;

        const candidateEntry = {
          data: freshData,
          expiresAt: Date.now() + ROUTE_DETAILS_TTL_MS,
        };
        if (!isUsableRouteCache(candidateEntry)) {
          throw new HttpError(
            "Invalid route details payload",
            502,
            freshData
          );
        }

        setErrors((prev) => {
          if (!(routeId in prev)) return prev;
          const next = { ...prev };
          delete next[routeId];
          return next;
        });
        setRoutesData((prev) => ({ ...prev, [routeId]: freshData }));
        setStaleRoutes((prev) => ({ ...prev, [routeId]: false }));
        setLoadingRoutes((prev) => ({ ...prev, [routeId]: false }));

        await writeCacheEntry(cacheKey, freshData, ROUTE_DETAILS_TTL_MS);
      } catch (err: unknown) {
        if (isStaleRun()) {
          if (fetchedRevisionRef.current.get(routeId) === targetRevision) {
            fetchedRevisionRef.current.delete(routeId);
          }
          return;
        }

        setLoadingRoutes((prev) => ({ ...prev, [routeId]: false }));
        if (!cachedData) {
          setErrors((prev) => ({ ...prev, [routeId]: getErrorMessage(err) }));
        }
      } finally {
        if (controllersRef.current.get(routeId) === controller) {
          controllersRef.current.delete(routeId);
        }
      }
    };

    for (const routeId of normalizedIds) {
      if (fetchedRevisionRef.current.get(routeId) === revision) {
        continue;
      }

      const previousController = controllersRef.current.get(routeId);
      if (previousController) {
        previousController.abort();
      }

      const controller = new AbortController();
      controllersRef.current.set(routeId, controller);
      fetchedRevisionRef.current.set(routeId, revision);
      void loadRoute(routeId, revision, controller);
    }
  }, [normalizedIds, revision, visible]);

  return {
    routesData,
    staleRoutes,
    loadingRoutes,
    errors,
    retry,
  };
}
