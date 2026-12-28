// Service alerts published by the backend on GET /alerts and on the service:alerts topic.
import { fetchJson } from "./http.ts";

type AlertTarget = Partial<Record<"routeId" | "line" | "stationCode" | "stopId" | "platform", string>>;

export interface ServiceAlert {
  id: string;
  source: string;
  kind: string;
  title: string;
  description: string;
  targets: AlertTarget[];
  url?: string | null;
}

function isServiceAlert(value: unknown): value is ServiceAlert {
  const alert = value as Partial<ServiceAlert> | null;
  return typeof alert?.id === "string" && typeof alert.title === "string" && Array.isArray(alert.targets);
}

/** The alerts of a response or message, or null when it has another shape. */
export function parseServiceAlerts(payload: unknown): ServiceAlert[] | null {
  const alerts = (payload as { alerts?: unknown } | null | undefined)?.alerts;
  return Array.isArray(alerts) ? alerts.filter(isServiceAlert) : null;
}

export async function getServiceAlerts(signal?: AbortSignal): Promise<ServiceAlert[]> {
  return parseServiceAlerts(await fetchJson<unknown>("/alerts", { signal })) ?? [];
}

const isWholeMetro = (target: AlertTarget) => target.line === "metro" && !target.stationCode;

/** Alerts about the whole network or the whole metro, worth showing over the map. */
export function networkAlerts(alerts: ServiceAlert[]): ServiceAlert[] {
  return alerts.filter((alert) => !alert.targets.length || alert.targets.some(isWholeMetro));
}

/** An alert about one platform matters only to who is looking at it. */
export function stationAlerts(alerts: ServiceAlert[], stationCode: string, platform: string | null): ServiceAlert[] {
  return alerts.filter((alert) =>
    alert.targets.some(
      (target) =>
        isWholeMetro(target) ||
        (target.stationCode === stationCode && (!target.platform || target.platform === platform)),
    ),
  );
}

export function busLineAlerts(alerts: ServiceAlert[], line: string, routeId?: number): ServiceAlert[] {
  return alerts.filter((alert) =>
    alert.targets.some((target) => target.line === line || (routeId !== undefined && target.routeId === String(routeId))),
  );
}

const DISMISSED_KEY = "antiwalk-dismissed-alerts";

export function readDismissedAlerts(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function writeDismissedAlerts(ids: string[]) {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(-50)));
  } catch {
    // Storage can be unavailable (private mode); the dismissal then lasts for the session.
  }
}
