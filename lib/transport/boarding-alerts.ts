import { createStore, del, set, values } from "idb-keyval";
import { fetchJson } from "./http.ts";
import { cancelPushAlert, requestPushSubscription, type WebPush } from "./push.ts";
import { RIDE_TOKEN_PATTERN } from "./rides.ts";

export interface BoardingLine {
  routeId: number;
  line: string;
}

/** The bus of a planned journey: the alert tells when to leave for its stop. */
export interface PlannedBus {
  tripId: number;
  /** When it should pass, in milliseconds. */
  expectedAt: number;
  leadMinutes: number;
  /** Again from Monday to Friday, at the same time of the timetable. */
  repeat?: boolean;
}

interface AlertReceipt {
  id: string;
  ownerToken: string;
  expiresAt: string;
}

export interface BoardingAlert extends BoardingLine, AlertReceipt {
  stopId: number;
  stopName?: string;
  /** When the bus of a planned journey should pass, in milliseconds. */
  expectedAt?: number;
  repeat?: boolean;
}

const DAY_MS = 24 * 60 * 60_000;
const SAME_BUS_MS = 30 * 60_000;

/** Whether it is Monday to Friday in Brasília, three hours behind UTC. */
export const isWeekday = (at: number) => new Date(at - 3 * 60 * 60_000).getUTCDay() % 6 !== 0;

/** Whether an alert already covers this planned bus or, without one, any bus of the line right now. */
export function isSameKind({ expectedAt, repeat }: Pick<BoardingAlert, "expectedAt" | "repeat">, planned?: PlannedBus) {
  if (!planned || expectedAt === undefined) return !planned && expectedAt === undefined;
  const gap = Math.abs(planned.expectedAt - expectedAt);
  if (!repeat || !isWeekday(planned.expectedAt)) return gap < SAME_BUS_MS;
  return Math.min(gap % DAY_MS, DAY_MS - (gap % DAY_MS)) < SAME_BUS_MS;
}

// Separate from the route cache. The service worker also removes the one-shot
// receipt on delivery, including when no window is open.
const store = createStore("antiwalk-boarding", "alerts");
const memory = new Map<string, BoardingAlert>();

function validReceipt(value: AlertReceipt, now: number) {
  return typeof value?.id === "string" && RIDE_TOKEN_PATTERN.test(value.id) &&
    typeof value.ownerToken === "string" && RIDE_TOKEN_PATTERN.test(value.ownerToken) &&
    typeof value.expiresAt === "string" && Date.parse(value.expiresAt) > now;
}

export async function forgetBoardingAlert(id: string) {
  memory.delete(id);
  try {
    await del(id, store);
  } catch {
    // Storage can be blocked in private windows.
  }
}

export async function readBoardingAlerts(now = Date.now()): Promise<BoardingAlert[]> {
  const alerts = [...memory.values()];
  try {
    alerts.push(...await values<BoardingAlert>(store));
  } catch {
    // A session-only receipt still lets the user cancel.
  }
  return alerts.filter((alert) => {
    if (validReceipt(alert, now) && Number.isSafeInteger(alert.stopId) &&
        Number.isSafeInteger(alert.routeId) && typeof alert.line === "string") return true;
    if (typeof alert?.id === "string") void forgetBoardingAlert(alert.id);
    return false;
  });
}

export async function createBoardingAlert(
  push: WebPush,
  { stopId, stopName, routeId, line }: BoardingLine & Pick<BoardingAlert, "stopId" | "stopName">,
  planned?: PlannedBus,
  turnstileToken?: string,
) {
  const subscription = await requestPushSubscription(push);
  const receipt = await fetchJson<AlertReceipt>("/boarding-alerts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      routeId, stopId, thresholdMinutes: planned?.leadMinutes ?? 5, subscription,
      ...(planned ? { tripId: planned.tripId, expectedAt: new Date(planned.expectedAt).toISOString() } : {}),
      ...(planned?.repeat ? { repeat: true } : {}),
      ...(turnstileToken ? { "cf-turnstile-response": turnstileToken } : {}),
    }),
    timeoutMs: 20_000,
  });
  if (!validReceipt(receipt, Date.now())) throw new Error("Invalid boarding alert");
  const { id, ownerToken, expiresAt } = receipt;
  const alert: BoardingAlert = { id, ownerToken, expiresAt, routeId, line, stopId, stopName, expectedAt: planned?.expectedAt, repeat: planned?.repeat };
  try {
    await set(id, alert, store);
  } catch {
    memory.set(id, alert);
  }
  return alert;
}

export async function cancelBoardingAlert({ id, ownerToken }: BoardingAlert) {
  await cancelPushAlert(`/boarding-alerts/${encodeURIComponent(id)}`, ownerToken);
  await forgetBoardingAlert(id);
}
