import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  cancelBoardingAlert,
  createBoardingAlert,
  isSameKind,
  readBoardingAlerts,
  readRingingAlerts,
} from "../lib/transport/boarding-alerts.ts";
import {
  getWebPush,
  hasRidePush,
  requestPushSubscription,
  setRidePush,
} from "../lib/transport/push.ts";
import { parseOwnRide, readOwnRide, saveOwnRide } from "../lib/transport/rides.ts";

test("um aviso só vale como ligado para o ônibus que ele cobre", () => {
  const at = (day: number, time: string) => Date.parse(`2026-12-${day}T${time}:00-03:00`);
  const bus = (expectedAt: number) => ({ tripId: 1, expectedAt, leadMinutes: 10 });
  const monday = { expectedAt: at(28, "07:10") };
  assert.equal(isSameKind({}), true);
  assert.equal(isSameKind(monday), false, "o aviso de sair não é o de 5 min antes");
  assert.equal(isSameKind({}, bus(at(28, "07:10"))), false);
  assert.equal(isSameKind(monday, bus(at(28, "07:12"))), true);
  assert.equal(isSameKind(monday, bus(at(28, "17:10"))), false);
  assert.equal(isSameKind(monday, bus(at(29, "07:10"))), false);
  assert.equal(isSameKind({ ...monday, repeat: true }, bus(at(29, "07:05"))), true);
  assert.equal(isSameKind({ ...monday, repeat: true }, bus(at(26, "07:10"))), false, "não toca no sábado");
});

const own = {
  ownerToken: "ABCDEFGHIJKLMNOPQRSTUV",
  shareToken: "abcdefghijklmnopqrstuv",
  line: "0.110",
  directionId: 1,
  vehicleId: "123",
};
const subscription = {
  endpoint: "https://web.push.apple.com/abc",
  keys: { auth: "auth", p256dh: "p256dh" },
};
const key = Buffer.alloc(65, 255);
key[0] = 4;
const config = { enabled: true, publicKey: key.toString("base64url") };

function browser(t: TestContext) {
  const notifications = {
    permission: "default",
    requestPermission: t.mock.fn(async () => (notifications.permission = "granted")),
  };
  const sub = { toJSON: () => ({ ...subscription, expirationTime: null }), unsubscribe: t.mock.fn() };
  let existing: typeof sub | null = null;
  const manager = {
    getSubscription: t.mock.fn(async () => existing),
    subscribe: t.mock.fn(async (options: PushSubscriptionOptionsInit) => {
      assert.equal(options.userVisibleOnly, true);
      assert.deepEqual(options.applicationServerKey, Uint8Array.from(key));
      return (existing = sub);
    }),
  };
  const registration = { pushManager: manager, showNotification: () => {} };
  const win = Object.assign(new EventTarget(), { isSecureContext: true, PushManager: class {} });
  const globals = {
    window: win,
    navigator: { serviceWorker: { ready: Promise.resolve(registration) } },
    Notification: notifications,
    localStorage: undefined,
    indexedDB: undefined,
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const calls: Array<{ path: string; method: string; auth: string | null; body: unknown }> = [];
  const replies: Response[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({
      path: new URL(url).pathname,
      method: init.method ?? "GET",
      auth: new Headers(init.headers).get("Authorization"),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    return replies.shift() ?? Response.json(config);
  });
  return { notifications, manager, sub, win, calls, replies };
}

test("push stays hidden without browser support or a configured API, with no permission prompt", async (t) => {
  assert.equal(await getWebPush(), null);
  const { notifications, manager, win, calls, replies } = browser(t);
  win.isSecureContext = false;
  assert.equal(await getWebPush(), null);
  assert.equal(calls.length, 0);
  win.isSecureContext = true;
  replies.push(Response.json({ ...config, enabled: false }), Response.json({ enabled: true, publicKey: "bad" }));
  assert.equal(await getWebPush(), null);
  assert.equal(await getWebPush(), null);
  const push = await getWebPush();
  assert.ok(push);
  assert.deepEqual(calls[0], { method: "GET", path: "/push/public-key", auth: null, body: null });
  assert.equal(notifications.requestPermission.mock.callCount(), 0);
  assert.equal(manager.getSubscription.mock.callCount(), 0);
  notifications.permission = "denied";
  await assert.rejects(requestPushSubscription(push), { name: "NotAllowedError" });
  assert.equal(notifications.requestPermission.mock.callCount(), 0);
  assert.equal(manager.subscribe.mock.callCount(), 0);
});

test("ride and boarding reuse one opt-in, send scoped credentials and cancel independently", async (t) => {
  const { notifications, manager, sub, calls, replies } = browser(t);
  const push = await getWebPush();
  assert.ok(push);
  const receipt = {
    id: "0123456789abcdefghijkl",
    ownerToken: "1234567890ABCDEFGHIJKL",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  replies.push(
    Response.json({ subscribed: true }, { status: 201 }),
    Response.json(receipt, { status: 201 }),
    Response.json({}, { status: 403 }),
    Response.json({ subscribed: false }),
    Response.json({}, { status: 404 }),
  );
  saveOwnRide(own);
  assert.equal(hasRidePush(own.shareToken), false);
  await setRidePush(own, push);
  assert.equal(hasRidePush(own.shareToken), true);
  assert.equal(hasRidePush("someone-elses-ride"), false);
  assert.equal(parseOwnRide(JSON.stringify(readOwnRide()))?.pushEnabled, true);
  const line = { routeId: 912, line: own.line };
  const alert = await createBoardingAlert(push, { ...line, stopId: 42 }, undefined, "turnstile");
  assert.deepEqual(await readBoardingAlerts(), [{ ...receipt, ...line, stopId: 42, stopName: undefined, expectedAt: undefined, repeat: undefined, endpoint: subscription.endpoint }]);
  assert.equal(notifications.requestPermission.mock.callCount(), 1);
  assert.equal(manager.subscribe.mock.callCount(), 1);
  await assert.rejects(setRidePush(own, null), { status: 403 });
  assert.equal(hasRidePush(own.shareToken), true);
  await setRidePush(own, null);
  assert.equal(hasRidePush(own.shareToken), false);
  assert.deepEqual(await readBoardingAlerts(), [alert]);
  await cancelBoardingAlert(alert); // Already delivered on the server.
  assert.deepEqual(await readBoardingAlerts(), []);
  assert.equal(sub.unsubscribe.mock.callCount(), 0);
  const path = `/rides/${own.shareToken}/push-subscription`;
  const auth = `Bearer ${own.ownerToken}`;
  assert.deepEqual(calls.slice(1), [
    { path, method: "POST", auth, body: { subscription } },
    { path: "/boarding-alerts", method: "POST", auth: null,
      body: { routeId: 912, stopId: 42, thresholdMinutes: 5, subscription, "cf-turnstile-response": "turnstile" } },
    { path, method: "DELETE", auth, body: null },
    { path, method: "DELETE", auth, body: null },
    { path: `/boarding-alerts/${receipt.id}`, method: "DELETE", auth: `Bearer ${receipt.ownerToken}`, body: null },
  ]);
  saveOwnRide(null);
});

test("an expired boarding alert disappears, failed cancellation retains the receipt, Turnstile is optional", async (t) => {
  const { calls, replies } = browser(t);
  const push = await getWebPush();
  assert.ok(push);
  const expires = Date.now() + 60_000;
  replies.push(
    Response.json({ id: own.shareToken, ownerToken: own.ownerToken, expiresAt: new Date(expires).toISOString() }),
    Response.json({}, { status: 503 }),
  );
  const planned = { tripId: 7, expectedAt: Date.parse("2026-12-28T10:12:00Z"), leadMinutes: 17, repeat: true };
  const alert = await createBoardingAlert(push, { stopId: 42, stopName: "Eixo", routeId: 912, line: own.line }, planned);
  assert.deepEqual(calls[1].body, {
    routeId: 912, stopId: 42, thresholdMinutes: 17, tripId: 7, expectedAt: "2026-12-28T10:12:00.000Z", repeat: true, subscription,
  });
  await assert.rejects(cancelBoardingAlert(alert), { status: 503 });
  assert.deepEqual(await readBoardingAlerts(expires - 1), [alert]);
  assert.deepEqual(await readBoardingAlerts(expires), []);
});

test("alerts of a push subscription the browser gave up are not shown as on", async (t) => {
  const { manager, notifications, calls, replies } = browser(t);
  const push = await getWebPush();
  assert.ok(push);
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const create = async (id: string) => {
    replies.push(Response.json({ id, ownerToken: own.ownerToken, expiresAt }));
    return createBoardingAlert(push, { stopId: 42, routeId: 912, line: own.line });
  };
  const alert = await create(own.shareToken);
  const current = { ...subscription, toJSON: () => subscription };
  manager.getSubscription.mock.mockImplementation(async () => current as never);
  assert.deepEqual(await readRingingAlerts(push), [alert]);
  // Blocked and allowed again: the browser has another subscription, and the server only knows the old one.
  manager.getSubscription.mock.mockImplementation(async () => ({ ...current, endpoint: "https://web.push.apple.com/new" }) as never);
  assert.deepEqual(await readRingingAlerts(push), []);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await readBoardingAlerts(), []);
  assert.deepEqual([calls.at(-1)?.method, calls.at(-1)?.path], ["DELETE", `/boarding-alerts/${alert.id}`]);
  notifications.permission = "granted";
  manager.getSubscription.mock.mockImplementation(async () => current as never);
  await create(own.ownerToken);
  notifications.permission = "denied";
  assert.deepEqual(await readRingingAlerts(push), []);
  await new Promise((resolve) => setTimeout(resolve, 10));
});

test("a late push response cannot revive a ride closed during activation", async (t) => {
  const { replies } = browser(t);
  const push = await getWebPush();
  assert.ok(push);
  saveOwnRide(own);
  replies.push(Response.json({ subscribed: true }));
  const pending = setRidePush(own, push);
  saveOwnRide(null);
  await pending;
  assert.equal(readOwnRide(), null);
});

test("mismatched VAPID server key unsubscribes stale subscription and forwards expirationTime", async (t) => {
  const { manager, notifications } = browser(t);
  notifications.permission = "granted";
  const oldKey = new Uint8Array(65).fill(7);
  oldKey[0] = 4;
  const staleUnsubscribe = t.mock.fn(async () => true);
  const futureExpiry = Date.now() + 120_000;
  const freshSub = {
    options: { applicationServerKey: Uint8Array.from(key).buffer },
    expirationTime: futureExpiry,
    toJSON: () => ({ ...subscription, expirationTime: futureExpiry }),
    unsubscribe: t.mock.fn(async () => true),
  };
  let current: typeof freshSub | { options: { applicationServerKey: ArrayBuffer }; expirationTime: null; toJSON: () => unknown; unsubscribe: typeof staleUnsubscribe } = {
    options: { applicationServerKey: oldKey.buffer },
    expirationTime: null,
    toJSON: () => ({ ...subscription, endpoint: "https://web.push.apple.com/old", expirationTime: null }),
    unsubscribe: staleUnsubscribe,
  };
  manager.getSubscription.mock.mockImplementation(async () => current as never);
  manager.subscribe.mock.mockImplementation(async () => (current = freshSub) as never);

  const push = await getWebPush();
  assert.ok(push);
  const result = await requestPushSubscription(push);
  assert.equal(staleUnsubscribe.mock.callCount(), 1);
  assert.equal(manager.subscribe.mock.callCount(), 1);
  assert.deepEqual(result, { ...subscription, expirationTime: futureExpiry });
});
