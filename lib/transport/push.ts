import { fetchJson, HttpError } from "./http.ts";
import { rideErrorMessage } from "./rides-api.ts";
import { readOwnRide, saveOwnRide, type OwnRide } from "./rides.ts";

export interface WebPush {
  manager: PushManager;
  applicationServerKey: Uint8Array<ArrayBuffer>;
}

/** Discovery never asks for permission or creates a subscription. */
export async function getWebPush(signal?: AbortSignal): Promise<WebPush | null> {
  if (
    typeof window === "undefined" || !window.isSecureContext ||
    !("serviceWorker" in navigator) || !("PushManager" in window) ||
    typeof Notification === "undefined" || typeof Notification.requestPermission !== "function"
  ) return null;

  // The layout registers the worker in production only. ready can stay pending
  // forever when registration is blocked.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 8000); }),
  ]).finally(() => clearTimeout(timer));
  if (
    !registration || typeof registration.showNotification !== "function" ||
    typeof registration.pushManager?.getSubscription !== "function" ||
    typeof registration.pushManager.subscribe !== "function"
  ) return null;

  const config = await fetchJson<{ enabled: boolean; publicKey: string | null }>(
    "/push/public-key",
    { cache: "no-store", signal },
  );
  const key = config?.publicKey;
  if (config?.enabled !== true || typeof key !== "string" || !/^[\w-]{87}=?$/.test(key)) return null;
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
  const applicationServerKey = Uint8Array.from(raw, (char) => char.charCodeAt(0));
  if (applicationServerKey.length !== 65 || applicationServerKey[0] !== 4) return null;
  return { manager: registration.pushManager, applicationServerKey };
}

function sameServerKey(
  existingKey: ArrayBuffer | ArrayBufferView | null | undefined,
  expected: Uint8Array,
): boolean {
  if (!existingKey) return true;
  const actual =
    existingKey instanceof ArrayBuffer
      ? new Uint8Array(existingKey)
      : new Uint8Array(existingKey.buffer, existingKey.byteOffset, existingKey.byteLength);
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < actual.length; i += 1) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

/** Called directly from a tap. All alerts on this device share the browser subscription. */
export async function requestPushSubscription({ manager, applicationServerKey }: WebPush) {
  const permission = Notification.permission === "default"
    ? await Notification.requestPermission()
    : Notification.permission;
  if (permission !== "granted") throw new DOMException("Permission required", "NotAllowedError");

  let subscription = await manager.getSubscription();
  if (subscription) {
    const expired =
      typeof subscription.expirationTime === "number" && subscription.expirationTime <= Date.now();
    const keyMismatch = !sameServerKey(
      subscription.options?.applicationServerKey,
      applicationServerKey,
    );
    if (expired || keyMismatch) {
      await subscription.unsubscribe().catch(() => false);
      subscription = null;
    }
  }
  if (!subscription) {
    subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey });
  }
  const { endpoint, expirationTime, keys } = subscription.toJSON();
  if (!endpoint || !keys?.auth || !keys.p256dh) throw new Error("Invalid push subscription");
  return {
    endpoint,
    ...(typeof expirationTime === "number" ? { expirationTime } : {}),
    keys: { auth: keys.auth, p256dh: keys.p256dh },
  };
}

export function pushErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Permita notificações para o Antiwalk nas configurações do navegador.";
  }
  return rideErrorMessage(error, "Não foi possível atualizar o aviso. Tente novamente.");
}

/** Remove just this alert, never unsubscribe the device from other alerts. */
export async function cancelPushAlert(path: string, ownerToken: string) {
  try {
    await fetchJson(path, { method: "DELETE", headers: { Authorization: `Bearer ${ownerToken}` } });
  } catch (error) {
    if (!(error instanceof HttpError && (error.status === 404 || error.status === 410))) throw error;
  }
}

export function hasRidePush(shareToken?: string): boolean {
  const own = readOwnRide();
  return own?.pushEnabled === true && own.shareToken === shareToken &&
    typeof Notification !== "undefined" && Notification.permission === "granted";
}

export async function setRidePush(own: OwnRide, push: WebPush | null) {
  const path = `/rides/${encodeURIComponent(own.shareToken)}/push-subscription`;
  if (push) {
    const subscription = await requestPushSubscription(push);
    await fetchJson(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${own.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ subscription }),
    });
  } else {
    await cancelPushAlert(path, own.ownerToken);
  }
  // A permission prompt or network request can outlive the ride card.
  const current = readOwnRide();
  if (current?.shareToken === own.shareToken) {
    saveOwnRide({ ...current, pushEnabled: Boolean(push) });
  }
}
