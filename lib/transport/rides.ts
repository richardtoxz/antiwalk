// Shared rides: a passenger says which bus they are on and gets a link that follows that bus
// by its own GPS. Everything here works without the network, so it can be tested alone.
import { snapToRoute, type LngLat } from "../geo/route-geometry.ts";
import { positionAgeLabel, positionQuality } from "./quality.ts";

export type RideEndReason =
  | "owner"
  | "arrived"
  | "trip-finished"
  | "signal-lost"
  | "expired";

export interface RideStop {
  stopId: number;
  name: string;
  lat: number;
  lng: number;
}

export interface Ride {
  status: "active" | "ended";
  endedReason: RideEndReason | null;
  endedAt: string | null;
  line: string;
  routeName: string;
  color: string | null;
  textColor: string | null;
  vehicleId: string;
  headsign: string;
  position: {
    lat: number;
    lng: number;
    observedAt: string | null;
    source: string;
  } | null;
  alightStop: RideStop | null;
  arrivalAt: string | null;
  remainingMeters: number | null;
  offRoute: boolean;
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
}

export interface RideTrip {
  /** Drawn shape as [lat, lng], like route details. */
  coordinates: [number, number][];
  stops: RideStop[];
}

export interface RideDetails {
  ride: Ride;
  trip: RideTrip;
}

export interface StartedRide extends RideDetails {
  shareToken: string;
  ownerToken: string;
}

export const RIDE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const OWN_RIDE_SCHEMA_VERSION = 1 as const;
export const OWN_RIDE_TTL_MS = 3 * 60 * 60 * 1000;

/** Address of the page that follows a ride. */
export function rideLink(shareToken: string, origin: string): string {
  return `${origin}/viagem/${shareToken}`;
}

/** The ride this device shares, kept so it can still be followed and ended after a reload. */
export interface OwnRide {
  shareToken: string;
  ownerToken: string;
  pushEnabled?: boolean;
  /** The alert that rings while the app is open: phones often reload it in the middle of a ride. */
  openAlert?: boolean;
  line: string;
  directionId: number;
  vehicleId: string;
  schemaVersion?: typeof OWN_RIDE_SCHEMA_VERSION;
  expiresAt?: number;
}

export function parseOwnRide(
  raw: string | null,
  now = Date.now()
): OwnRide | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }

    const value = parsed as Record<string, unknown>;
    if (
      typeof value.shareToken !== "string" ||
      typeof value.ownerToken !== "string"
    ) {
      return null;
    }
    if (
      !RIDE_TOKEN_PATTERN.test(value.shareToken) ||
      !RIDE_TOKEN_PATTERN.test(value.ownerToken)
    ) {
      return null;
    }
    if (typeof value.line !== "string" || typeof value.vehicleId !== "string") {
      return null;
    }

    if (
      value.schemaVersion !== undefined &&
      value.schemaVersion !== OWN_RIDE_SCHEMA_VERSION
    ) {
      return null;
    }

    let expiresAt: number;
    if (value.expiresAt === undefined) {
      expiresAt = now + OWN_RIDE_TTL_MS;
    } else if (
      typeof value.expiresAt === "number" &&
      Number.isFinite(value.expiresAt)
    ) {
      expiresAt = value.expiresAt;
    } else if (typeof value.expiresAt === "string") {
      const parsedTs = Date.parse(value.expiresAt);
      if (!Number.isFinite(parsedTs)) return null;
      expiresAt = parsedTs;
    } else {
      return null;
    }

    if (expiresAt <= now) {
      return null;
    }

    return {
      shareToken: value.shareToken,
      ownerToken: value.ownerToken,
      ...(value.pushEnabled === true ? { pushEnabled: true } : {}),
      ...(value.openAlert === true ? { openAlert: true } : {}),
      line: value.line,
      vehicleId: value.vehicleId,
      directionId:
        typeof value.directionId === "number" &&
        Number.isInteger(value.directionId)
          ? value.directionId
          : 0,
      schemaVersion: OWN_RIDE_SCHEMA_VERSION,
      expiresAt,
    };
  } catch {
    return null;
  }
}

const OWN_RIDE_KEY = "antiwalk-own-ride";
const OWN_RIDE_EVENT = "antiwalk-own-ride-change";
// Where the ride is kept when the browser refuses storage (some private windows).
let memoryRide: OwnRide | null = null;
let storageWorks = true;
let ownCache: { raw: string | null; ride: OwnRide | null } = {
  raw: null,
  ride: null,
};

/** Same object until the stored value changes, as useSyncExternalStore requires. */
export function readOwnRide(): OwnRide | null {
  if (!storageWorks) {
    if (
      memoryRide &&
      typeof memoryRide.expiresAt === "number" &&
      memoryRide.expiresAt <= Date.now()
    ) {
      memoryRide = null;
    }
    return memoryRide;
  }

  if (typeof window === "undefined") {
    return null;
  }

  let raw: string | null;
  try {
    raw = localStorage.getItem(OWN_RIDE_KEY);
  } catch {
    return memoryRide;
  }

  if (raw !== ownCache.raw) {
    const parsed = parseOwnRide(raw);
    if (raw !== null && parsed === null) {
      try {
        localStorage.removeItem(OWN_RIDE_KEY);
      } catch {
        // Ignore cleanup failure.
      }
      ownCache = { raw: null, ride: null };
    } else {
      ownCache = { raw, ride: parsed };
    }
  } else if (
    ownCache.ride &&
    typeof ownCache.ride.expiresAt === "number" &&
    ownCache.ride.expiresAt <= Date.now()
  ) {
    try {
      localStorage.removeItem(OWN_RIDE_KEY);
    } catch {
      // Ignore cleanup failure.
    }
    ownCache = { raw: null, ride: null };
  }

  return ownCache.ride;
}

export const readOwnRideOnServer = (): OwnRide | null => null;

export function saveOwnRide(ride: OwnRide | null, now = Date.now()) {
  const normalized: OwnRide | null = ride
    ? {
        ...ride,
        directionId: Number.isInteger(ride.directionId) ? ride.directionId : 0,
        schemaVersion: OWN_RIDE_SCHEMA_VERSION,
        expiresAt:
          typeof ride.expiresAt === "number" && Number.isFinite(ride.expiresAt)
            ? ride.expiresAt
            : now + OWN_RIDE_TTL_MS,
      }
    : null;

  memoryRide = normalized;

  if (typeof window === "undefined") {
    return;
  }

  try {
    if (normalized) {
      const serialized = JSON.stringify(normalized);
      localStorage.setItem(OWN_RIDE_KEY, serialized);
      ownCache = { raw: serialized, ride: normalized };
    } else {
      localStorage.removeItem(OWN_RIDE_KEY);
      ownCache = { raw: null, ride: null };
    }
    storageWorks = true;
  } catch {
    storageWorks = false;
  }

  window.dispatchEvent(new Event(OWN_RIDE_EVENT));
}

export function subscribeOwnRide(notify: () => void) {
  if (typeof window === "undefined") {
    return () => {};
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key === OWN_RIDE_KEY || event.key === null) {
      notify();
    }
  };

  window.addEventListener(OWN_RIDE_EVENT, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(OWN_RIDE_EVENT, notify);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Stops still ahead of the bus on the line it runs ([lng, lat]), in trip order. Stops are
 * placed walking forward, so neither end of a loop is taken for the other. When the
 * bus is off the line every stop is offered and the server decides.
 */
export function stopsAhead(
  line: LngLat[],
  stops: RideStop[],
  bus: LngLat
): RideStop[] {
  const busAt = snapToRoute(line, bus, { maxMeters: 100 });
  if (!busAt) return stops;
  const ahead: RideStop[] = [];
  let previous = 0;
  for (const stop of stops) {
    const at = snapToRoute(line, [stop.lng, stop.lat], {
      maxMeters: 80,
      previousAlong: previous,
    });
    if (!at) continue;
    previous = at.along;
    if (at.along > busAt.along + 30) ahead.push(stop);
  }
  return ahead;
}

const clock = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
});

/** Whole minutes until the forecast arrival (at least 0), or null without a forecast. */
export function minutesUntil(arrivalAt: string | null, now: number): number | null {
  const at = arrivalAt ? Date.parse(arrivalAt) : NaN;
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 60000)) : null;
}

export function endedText(ride: Ride): string {
  switch (ride.endedReason) {
    case "arrived":
      return ride.alightStop
        ? `Chegou em ${ride.alightStop.name}`
        : "Chegou ao destino";
    case "trip-finished":
      return "O ônibus terminou a viagem";
    case "signal-lost":
      return "O GPS do ônibus parou de responder";
    case "expired":
      return "O compartilhamento passou de 3 horas e terminou";
    default:
      return "A viagem foi encerrada por quem compartilhou";
  }
}

/** Main line of a ride's status: where it goes and when it gets there. */
export function rideHeadline(ride: Ride, now: number): string {
  if (ride.status === "ended") return endedText(ride);
  if (!ride.alightStop) return `Sentido ${ride.headsign}`;
  const minutes = minutesUntil(ride.arrivalAt, now);
  if (minutes === null) return `A caminho de ${ride.alightStop.name}`;
  if (minutes <= 1) return `Chegando em ${ride.alightStop.name}`;
  return `Chega em ${ride.alightStop.name} em ${minutes} min, por volta de ${clock.format(Date.parse(ride.arrivalAt!))}`;
}

/** Whether the bus is really being seen now, and not only the ride still open. */
export const isRideLive = (ride: Ride | null, now: number): boolean =>
  ride?.status === "active" && ride.position !== null && positionQuality(ride.position, now) === "fresh";

/** A warning about the position, or null while it is fresh. */
export function ridePositionNote(ride: Ride, now: number, alertOn = false): string | null {
  if (ride.status !== "active") return null;
  // From a position this old or off the route, the server only has its last forecast to send the alert.
  const risk = alertOn ? " O aviso para descer pode atrasar: fique de olho na sua parada." : "";
  if (!ride.position) return `Aguardando a posição do ônibus.${risk}`;
  if (ride.offRoute) {
    return `O ônibus está fora do trajeto previsto, então não há previsão agora.${risk}`;
  }
  const quality = positionQuality(ride.position, now);
  return quality === "fresh"
    ? null
    : `${positionAgeLabel(ride.position, now)}.${quality === "stale" ? "" : risk}`;
}

/** "faltam 2,1 km" or "faltam 350 m" to the stop, or null without one. */
export function remainingText(meters: number | null): string | null {
  if (meters === null || !Number.isFinite(meters) || meters < 0) return null;
  if (meters >= 1000) {
    return `faltam ${(meters / 1000).toLocaleString("pt-BR", {
      maximumFractionDigits: 1,
    })} km`;
  }
  return `faltam ${Math.max(10, Math.round(meters / 10) * 10)} m`;
}

export function rideShareText(
  ride: Pick<Ride, "line" | "vehicleId" | "alightStop">
): string {
  const destination = ride.alightStop
    ? `, indo para ${ride.alightStop.name}`
    : "";
  return `Estou no ônibus ${ride.line} (veículo ${ride.vehicleId})${destination}. Acompanhe por aqui:`;
}
