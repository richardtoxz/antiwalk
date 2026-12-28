import test from "node:test";
import assert from "node:assert/strict";
import {
  readConnection,
  reportReachable,
  reportUnreachable,
  resetConnectionForTests,
  retryNow,
  subscribeConnection,
} from "../lib/transport/connection.ts";

const originalFetch = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  resetConnectionForTests();
});

test("concurrent probe calls are serialized and late failure cannot revert online to server-down", async () => {
  let fetchCalls = 0;
  let rejectProbe!: (err: unknown) => void;

  globalThis.fetch = (() => {
    fetchCalls += 1;
    return new Promise<Response>((_resolve, reject) => {
      rejectProbe = reject;
    });
  }) as typeof fetch;

  reportUnreachable();
  assert.equal(readConnection().status, "server-down");

  // Trigger probe #1 and immediately call retryNow again while probe #1 is still in flight.
  retryNow();
  retryNow();
  assert.equal(fetchCalls, 1);

  // Another request succeeds while probe #1 is still pending -> state becomes online.
  reportReachable();
  assert.equal(readConnection().status, "online");

  // Now probe #1 fails late: state must remain online and must not schedule a retry.
  rejectProbe(new TypeError("late network failure"));
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(readConnection().status, "online");
  assert.equal(readConnection().nextRetryAt, null);
});

test("probe returning 200 restores connection to online", async () => {
  globalThis.fetch = (async () => new Response("ok", { status: 200 })) as typeof fetch;

  reportUnreachable();
  assert.equal(readConnection().status, "server-down");

  retryNow();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(readConnection().status, "online");
  assert.equal(readConnection().nextRetryAt, null);
});

test("probes are suspended while navigator.onLine is false", async () => {
  const navigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response("ok", { status: 200 });
  }) as typeof fetch;

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: false },
  });

  try {
    reportUnreachable();
    assert.equal(readConnection().status, "offline");
    assert.equal(readConnection().nextRetryAt, null);

    retryNow();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(fetchCalls, 0);

    // The app opened without a connection says so before any request fails.
    resetConnectionForTests();
    const windowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
    try {
      subscribeConnection(() => {});
      assert.equal(readConnection().status, "offline");
      resetConnectionForTests();
    } finally {
      if (windowDesc) Object.defineProperty(globalThis, "window", windowDesc);
      else delete (globalThis as Record<string, unknown>).window;
    }
  } finally {
    if (navigatorDesc) {
      Object.defineProperty(globalThis, "navigator", navigatorDesc);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  }
});

test("probes suspend while document is hidden and resume on visibilitychange", async () => {
  const winTarget = new EventTarget();
  const docTarget = new EventTarget();
  let visibilityState: "visible" | "hidden" = "hidden";
  Object.defineProperty(docTarget, "visibilityState", {
    configurable: true,
    get: () => visibilityState,
  });

  const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "window", { configurable: true, value: winTarget });
  Object.defineProperty(globalThis, "document", { configurable: true, value: docTarget });

  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response("ok", { status: 200 });
  }) as typeof fetch;

  try {
    reportUnreachable();
    assert.equal(readConnection().status, "server-down");
    assert.equal(readConnection().nextRetryAt, null);
    assert.equal(fetchCalls, 0);

    visibilityState = "visible";
    docTarget.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(fetchCalls, 1);
    assert.equal(readConnection().status, "online");
  } finally {
    resetConnectionForTests();
    if (prevWinDesc) {
      Object.defineProperty(globalThis, "window", prevWinDesc);
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
    if (prevDocDesc) {
      Object.defineProperty(globalThis, "document", prevDocDesc);
    } else {
      delete (globalThis as Record<string, unknown>).document;
    }
  }
});
