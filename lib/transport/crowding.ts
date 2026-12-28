import { fetchJson, HttpError } from "./http.ts";

export type CrowdingLevel = "empty" | "moderate" | "crowded";

export interface VehicleCrowding {
  level: CrowdingLevel;
  reports: number;
  updatedAt: string;
  expiresAt: string;
}

export interface VehicleCrowdingResponse {
  vehicleId: string;
  crowding: VehicleCrowding | null;
}

/** Crowding reports expire after 18 minutes on the backend; never display older ones. */
export const CROWDING_TTL_MS = 18 * 60_000;

const VEHICLE_ID_RE = /^[\w.-]{1,48}$/;

export const CROWDING_LEVELS: readonly CrowdingLevel[] = [
  "empty",
  "moderate",
  "crowded",
] as const;

export function isValidCrowdingVehicleId(vehicleId: string): boolean {
  return typeof vehicleId === "string" && VEHICLE_ID_RE.test(vehicleId);
}

export function isCrowdingLevel(value: unknown): value is CrowdingLevel {
  return value === "empty" || value === "moderate" || value === "crowded";
}

/** Validates a crowding payload from the network without checking clock expiry yet. */
export function parseCrowding(raw: unknown): VehicleCrowding | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  if (!isCrowdingLevel(candidate.level)) {
    return null;
  }
  if (
    typeof candidate.reports !== "number" ||
    !Number.isSafeInteger(candidate.reports) ||
    candidate.reports < 1
  ) {
    return null;
  }
  if (
    typeof candidate.updatedAt !== "string" ||
    typeof candidate.expiresAt !== "string"
  ) {
    return null;
  }
  const updatedMs = Date.parse(candidate.updatedAt);
  const expiresMs = Date.parse(candidate.expiresAt);
  if (!Number.isFinite(updatedMs) || !Number.isFinite(expiresMs)) {
    return null;
  }
  if (expiresMs <= updatedMs) {
    return null;
  }

  return {
    level: candidate.level,
    reports: candidate.reports,
    updatedAt: candidate.updatedAt,
    expiresAt: candidate.expiresAt,
  };
}

/** Returns true when a crowding summary has expired by either expiresAt or the 18-minute TTL. */
export function isCrowdingExpired(
  crowding: VehicleCrowding,
  now = Date.now(),
): boolean {
  if (!Number.isFinite(now)) return true;
  const updatedMs = Date.parse(crowding.updatedAt);
  const expiresMs = Date.parse(crowding.expiresAt);
  if (!Number.isFinite(updatedMs) || !Number.isFinite(expiresMs)) {
    return true;
  }
  const effectiveExpiresMs = Math.min(expiresMs, updatedMs + CROWDING_TTL_MS);
  return now >= effectiveExpiresMs;
}

/** Parses crowding data and drops expired reports so stale levels are never shown. */
export function getActiveCrowding(
  raw: unknown,
  now = Date.now(),
): VehicleCrowding | null {
  const parsed = parseCrowding(raw);
  if (!parsed) return null;
  return isCrowdingExpired(parsed, now) ? null : parsed;
}

/** Picks the freshest non-expired crowding reading between two sources (e.g. SSE vs local POST). */
export function pickFresherCrowding(
  first: unknown,
  second: unknown,
  now = Date.now(),
): VehicleCrowding | null {
  const a = getActiveCrowding(first, now);
  const b = getActiveCrowding(second, now);
  if (!a) return b;
  if (!b) return a;
  const aUpdated = Date.parse(a.updatedAt);
  const bUpdated = Date.parse(b.updatedAt);
  if (bUpdated > aUpdated) return b;
  if (aUpdated > bUpdated) return a;
  return b.reports > a.reports ? b : a;
}

export function crowdingLabel(level: CrowdingLevel): string {
  switch (level) {
    case "empty":
      return "Vazio";
    case "moderate":
      return "Moderado";
    case "crowded":
      return "Lotado";
  }
}

export function crowdingAgeLabel(
  crowding: Pick<VehicleCrowding, "updatedAt">,
  now = Date.now(),
): string {
  const updatedMs = Date.parse(crowding.updatedAt);
  if (!Number.isFinite(updatedMs) || !Number.isFinite(now)) {
    return "agora";
  }
  const deltaMs = Math.max(0, now - updatedMs);
  const minutes = Math.floor(deltaMs / 60_000);
  if (minutes < 1) return "agora";
  return `há ${minutes} min`;
}

export function crowdingReportsLabel(reports: number): string {
  return reports === 1 ? "1 relato" : `${reports} relatos`;
}

export function crowdingSummaryLabel(
  crowding: VehicleCrowding,
  now = Date.now(),
): string {
  return `${crowdingLabel(crowding.level)} · ${crowdingAgeLabel(crowding, now)}`;
}

export function crowdingAriaLabel(
  crowding: VehicleCrowding,
  now = Date.now(),
): string {
  return `Lotação: ${crowdingLabel(crowding.level)}, ${crowdingAgeLabel(crowding, now)}, ${crowdingReportsLabel(crowding.reports)}`;
}

export function parseCrowdingResponse(raw: unknown): VehicleCrowding | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as { crowding?: unknown };
  return parseCrowding(candidate.crowding);
}

/**
 * Fetches current crowding for a single vehicle.
 * Degrades silently to null on 404/503 or malformed payloads.
 */
export async function getVehicleCrowding(
  vehicleId: string,
  signal?: AbortSignal,
): Promise<VehicleCrowding | null> {
  if (!isValidCrowdingVehicleId(vehicleId)) {
    return null;
  }
  try {
    const payload = await fetchJson<unknown>(
      `/vehicles/${encodeURIComponent(vehicleId)}/crowding`,
      { signal, cache: "no-store", timeoutMs: 12_000 },
    );
    return parseCrowdingResponse(payload);
  } catch (error) {
    if (error instanceof HttpError && (error.status === 404 || error.status === 503)) {
      return null;
    }
    throw error;
  }
}

/** Submits a passenger crowding vote for a live vehicle. */
export async function reportVehicleCrowding(
  vehicleId: string,
  level: CrowdingLevel,
  turnstileToken?: string,
): Promise<VehicleCrowding | null> {
  if (!isValidCrowdingVehicleId(vehicleId) || !isCrowdingLevel(level)) {
    throw new RangeError("Invalid vehicleId or crowding level");
  }
  const payload = await fetchJson<unknown>(
    `/vehicles/${encodeURIComponent(vehicleId)}/crowding`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level,
        ...(turnstileToken ? { "cf-turnstile-response": turnstileToken } : {}),
      }),
      timeoutMs: 20_000,
    },
  );
  return parseCrowdingResponse(payload);
}

function serverErrorText(details: unknown): string | null {
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return null;
  }
  const message = (details as { error?: unknown }).error;
  return typeof message === "string" && message.trim().length > 0
    ? message.trim()
    : null;
}

/** User-facing Portuguese error messages for crowding report failures. */
export function crowdingErrorMessage(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.status === 0) {
      return "Sem conexão com o servidor. Tente novamente.";
    }
    if (error.status === 503 || error.status === 404) {
      return "Relatos de lotação indisponíveis no momento.";
    }
    const serverMessage = serverErrorText(error.details);
    if (error.status === 409) {
      return (
        serverMessage ??
        "Sem posição recente deste ônibus para registrar a lotação."
      );
    }
    if (error.status === 429) {
      return (
        serverMessage ?? "Muitos relatos agora. Tente novamente em um minuto."
      );
    }
    if (error.status === 403) {
      return (
        serverMessage ?? "Verificação de segurança recusada. Tente novamente."
      );
    }
    if (error.status === 400) {
      return serverMessage ?? "Não foi possível validar este relato.";
    }
    if (serverMessage) return serverMessage;
  }
  return "Não foi possível enviar a lotação agora.";
}
