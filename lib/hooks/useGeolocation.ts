"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { askPosition } from "../geo/current-position.ts";

export type GeolocationStatus =
  | "idle"
  | "locating"
  | "ready"
  | "denied"
  | "unavailable";

export type GeolocationErrorKind = "denied" | "unavailable";

export interface GeoCoords {
  lat: number;
  lng: number;
}

export interface LocateCallOptions {
  maximumAge?: number;
  timeout?: number;
  enableHighAccuracy?: boolean;
  /** Farther off than this, in meters, a kept position is asked for again. */
  goodEnough?: number;
  onSuccess?: (coords: GeoCoords) => void;
  onError?: (kind: GeolocationErrorKind, message: string) => void;
}

export interface UseGeolocationOptions {
  /** Automatically request location when permission is already granted or transitions to granted. */
  autoLocateWhenGranted?: boolean;
  /** Maximum age of cached position in ms (default: 60_000). */
  maximumAge?: number;
  /** Timeout in ms (default: 10_000). */
  timeout?: number;
  /** Request high-accuracy GPS (default: true). */
  enableHighAccuracy?: boolean;
  /** Default success callback when a fresh fix resolves for the active request. */
  onSuccess?: (coords: GeoCoords) => void;
  /** Default error callback when a request fails for the active request. */
  onError?: (kind: GeolocationErrorKind, message: string) => void;
}

export interface UseGeolocationReturn {
  status: GeolocationStatus;
  isLocating: boolean;
  position: GeoCoords | null;
  permission: PermissionState | "unknown";
  error: string | null;
  locate: (options?: LocateCallOptions) => boolean;
  refresh: (options?: Omit<LocateCallOptions, "maximumAge">) => boolean;
  cancel: () => void;
  clearError: () => void;
}

const UNSUPPORTED_MESSAGE =
  "A localização não está disponível neste navegador.";
const DENIED_MESSAGE =
  "Permissão de localização bloqueada. Libere o acesso no navegador e tente novamente.";
const UNAVAILABLE_MESSAGE =
  "Não foi possível obter sua localização agora. Confira se o GPS está ativado e tente novamente.";

export function useGeolocation(
  options: UseGeolocationOptions = {},
): UseGeolocationReturn {
  const {
    autoLocateWhenGranted = false,
    maximumAge = 60_000,
    timeout = 10_000,
    enableHighAccuracy = true,
    onSuccess,
    onError,
  } = options;

  const [status, setStatus] = useState<GeolocationStatus>("idle");
  const [isLocating, setIsLocating] = useState(false);
  const [position, setPosition] = useState<GeoCoords | null>(null);
  const [permission, setPermission] = useState<PermissionState | "unknown">(
    "unknown",
  );
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  /** Ends the request under way with a failure. Null when there is none. */
  const failRequestRef = useRef<((kind: GeolocationErrorKind) => void) | null>(null);
  const statusRef = useRef<GeolocationStatus>("idle");
  const positionRef = useRef<GeoCoords | null>(null);
  const permissionRef = useRef(permission);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  const autoLocateRef = useRef(autoLocateWhenGranted);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    permissionRef.current = permission;
  }, [permission]);

  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    autoLocateRef.current = autoLocateWhenGranted;
  }, [autoLocateWhenGranted]);

  const cancel = useCallback(() => {
    requestIdRef.current += 1;
    failRequestRef.current = null;
    setIsLocating(false);
    setStatus((current) =>
      current === "locating" ? (positionRef.current ? "ready" : "idle") : current,
    );
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const locate = useCallback(
    (callOptions: LocateCallOptions = {}): boolean => {
      const successCb = callOptions.onSuccess ?? onSuccessRef.current;
      const errorCb = callOptions.onError ?? onErrorRef.current;

      if (
        typeof navigator === "undefined" ||
        !("geolocation" in navigator) ||
        typeof navigator.geolocation?.getCurrentPosition !== "function"
      ) {
        if (!positionRef.current) {
          setStatus("unavailable");
        }
        setIsLocating(false);
        setError(UNSUPPORTED_MESSAGE);
        errorCb?.("unavailable", UNSUPPORTED_MESSAGE);
        return false;
      }

      const requestId = ++requestIdRef.current;
      setIsLocating(true);
      setError(null);
      if (!positionRef.current) {
        setStatus("locating");
      }

      const isCurrent = () => mountedRef.current && requestIdRef.current === requestId;
      const fail = (kind: GeolocationErrorKind) => {
        if (!isCurrent() || !failRequestRef.current) return;
        failRequestRef.current = null;
        const message = kind === "denied" ? DENIED_MESSAGE : UNAVAILABLE_MESSAGE;

        setIsLocating(false);
        setError(message);
        if (kind === "denied" || !positionRef.current) {
          statusRef.current = kind;
          setStatus(kind);
        }
        errorCb?.(kind, message);
      };
      failRequestRef.current = fail;

      askPosition(
        navigator.geolocation,
        {
          enableHighAccuracy: callOptions.enableHighAccuracy ?? enableHighAccuracy,
          timeout: callOptions.timeout ?? timeout,
          maximumAge: callOptions.maximumAge ?? maximumAge,
          goodEnough: callOptions.goodEnough,
          asking: () => isCurrent() && permissionRef.current === "prompt",
        },
        ({ latitude: lat, longitude: lng }) => {
          if (!isCurrent() || !failRequestRef.current) return;
          failRequestRef.current = null;
          const coords: GeoCoords = { lat, lng };
          positionRef.current = coords;
          statusRef.current = "ready";
          setPosition(coords);
          setStatus("ready");
          setIsLocating(false);
          setError(null);
          successCb?.(coords);
        },
        fail,
      );

      return true;
    },
    [enableHighAccuracy, maximumAge, timeout],
  );

  const refresh = useCallback(
    (callOptions: Omit<LocateCallOptions, "maximumAge"> = {}): boolean =>
      locate({ ...callOptions, maximumAge: 0 }),
    [locate],
  );

  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("permissions" in navigator) ||
      typeof navigator.permissions?.query !== "function"
    ) {
      return;
    }

    let cancelled = false;
    let permissionStatus: PermissionStatus | null = null;

    const handlePermissionChange = () => {
      if (cancelled || !mountedRef.current || !permissionStatus) return;
      const nextState = permissionStatus.state;
      setPermission(nextState);

      if (nextState === "granted") {
        setError(null);
        // A request under way gets its answer now, and whoever made it is waiting for it.
        if (!failRequestRef.current && (autoLocateRef.current || statusRef.current === "denied")) {
          locate();
        }
      } else if (nextState === "denied") {
        // This can come before the browser answers the request, which whoever made it still needs.
        failRequestRef.current?.("denied");
        if (statusRef.current !== "idle") {
          statusRef.current = "denied";
          setStatus("denied");
          setError(DENIED_MESSAGE);
        }
      }
    };

    navigator.permissions
      .query({ name: "geolocation" as PermissionName })
      .then((perm) => {
        if (cancelled || !mountedRef.current) return;
        permissionStatus = perm;
        setPermission(perm.state);
        if (perm.state === "granted" && autoLocateRef.current && !failRequestRef.current) {
          locate();
        }
        if (typeof perm.addEventListener === "function") {
          perm.addEventListener("change", handlePermissionChange);
        } else {
          perm.onchange = handlePermissionChange;
        }
      })
      .catch(() => {
        // Permissions API unsupported or blocked for geolocation (e.g. older Safari).
      });

    return () => {
      cancelled = true;
      if (permissionStatus) {
        if (typeof permissionStatus.removeEventListener === "function") {
          permissionStatus.removeEventListener("change", handlePermissionChange);
        } else if (permissionStatus.onchange === handlePermissionChange) {
          permissionStatus.onchange = null;
        }
      }
    };
  }, [locate]);

  return {
    status,
    isLocating,
    position,
    permission,
    error,
    locate,
    refresh,
    cancel,
    clearError,
  };
}
