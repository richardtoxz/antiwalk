import { createStore, del, set, values } from "idb-keyval";
import { fetchJson } from "./http.ts";
import { cancelPushAlert, requestPushSubscription, type WebPush } from "./push.ts";
import { RIDE_TOKEN_PATTERN } from "./rides.ts";

export interface BoardingLine {
  routeId: number;
  line: string;
}

interface AlertReceipt {
  id: string;
  ownerToken: string;
  expiresAt: string;
}

export interface BoardingAlert extends BoardingLine, AlertReceipt {
  stopId: number;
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
  stopId: number,
  { routeId, line }: BoardingLine,
  turnstileToken?: string,
) {
  const subscription = await requestPushSubscription(push);
  const receipt = await fetchJson<AlertReceipt>("/boarding-alerts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      routeId, stopId, thresholdMinutes: 5, subscription,
      ...(turnstileToken ? { "cf-turnstile-response": turnstileToken } : {}),
    }),
    timeoutMs: 20_000,
  });
  if (!validReceipt(receipt, Date.now())) throw new Error("Invalid boarding alert");
  const { id, ownerToken, expiresAt } = receipt;
  const alert = { id, ownerToken, expiresAt, routeId, line, stopId };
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
