import test from "node:test";
import assert from "node:assert/strict";
import type { EventSourceMessage, FetchEventSourceInit } from "@microsoft/fetch-event-source";
import { SseTransportClient } from "../lib/transport/sse.ts";
import {
  readConnection,
  reportUnreachable,
  resetConnectionForTests,
} from "../lib/transport/connection.ts";

interface CapturedCall {
  url: string;
  init: FetchEventSourceInit;
}

function createFakeEventSource() {
  const calls: CapturedCall[] = [];
  const fn = async (
    input: RequestInfo,
    init: FetchEventSourceInit
  ): Promise<void> => {
    calls.push({ url: String(input), init });
  };
  return { calls, fn };
}

test.afterEach(() => {
  resetConnectionForTests();
});

test("the first message of a stream resets failureCount and exits fallback mode", async () => {
  const fake = createFakeEventSource();
  const client = new SseTransportClient({
    baseUrl: "http://example.test",
    eventSourceFn: fake.fn,
    random: () => 0,
  });

  const fallbackChanges: boolean[] = [];
  client.onFallbackChange((v) => fallbackChanges.push(v));

  client.setMonitoredRoutes([10, 10, 2]);
  assert.equal(fake.calls.length, 1);
  // Deduplicated and numerically sorted
  assert.equal(fake.calls[0].url, "http://example.test/api/monitor/sse/2,10");

  // Same routes in different order must not reconnect.
  client.setMonitoredRoutes([2, 10]);
  assert.equal(fake.calls.length, 1);

  const call = fake.calls[0];
  // Simulate 3 failures to trigger fallback polling mode.
  for (let i = 0; i < 3; i++) {
    try {
      call.init.onerror?.(new Error("transient failure"));
    } catch {
      // Expected rethrow from onerror
    }
  }
  assert.equal(client.isFallback, true);
  assert.deepEqual(fallbackChanges, [false, true]);

  // An accepted stream proves nothing until something arrives through it.
  const okResponse = new Response(null, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
  await call.init.onopen?.(okResponse);
  assert.equal(client.isFallback, true);
  call.init.onmessage?.({ id: "", event: "", data: "" });
  assert.equal(client.isFallback, false);
  assert.deepEqual(fallbackChanges, [false, true, false]);

  // A single subsequent failure must NOT jump straight back to fallback (proves failureCount reset to 0).
  try {
    call.init.onerror?.(new Error("single blip"));
  } catch {
    // Expected rethrow
  }
  assert.equal(client.isFallback, false);

  client.disconnect();
});

test("listener error is isolated and does not block other listeners", () => {
  const fake = createFakeEventSource();
  const client = new SseTransportClient({
    baseUrl: "http://example.test",
    eventSourceFn: fake.fn,
  });

  const received: unknown[] = [];
  client.subscribe(() => {
    throw new Error("boom");
  });
  client.subscribe((payload) => {
    received.push(payload);
  });

  client.setMonitoredRoutes([42]);
  const call = fake.calls[0];

  const validMsg: EventSourceMessage = {
    id: "1",
    event: "message",
    data: JSON.stringify({ topic: "mobilibus:vehicles:42", data: { vehicles: [] } }),
  };

  assert.doesNotThrow(() => call.init.onmessage?.(validMsg));
  assert.equal(received.length, 1);

  // Malformed JSON is also ignored safely.
  const badMsg: EventSourceMessage = {
    id: "2",
    event: "message",
    data: "{not-json",
  };
  assert.doesNotThrow(() => call.init.onmessage?.(badMsg));
  assert.equal(received.length, 1);

  client.disconnect();
});

test("permanent 4xx errors do not enter a retry loop", async () => {
  for (const status of [400, 401, 403, 404]) {
    let timersScheduled = 0;
    const origSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      timersScheduled += 1;
      return origSetTimeout(...args);
    }) as typeof setTimeout;

    try {
      const fake = createFakeEventSource();
      const client = new SseTransportClient({
        baseUrl: "http://example.test",
        eventSourceFn: fake.fn,
      });

      client.setMonitoredRoutes([99]);
      timersScheduled = 0; // the first attempt has its own timer, against silence
      const call = fake.calls[0];
      const badResponse = new Response("denied", { status });

      let thrown: unknown;
      try {
        await call.init.onopen?.(badResponse);
      } catch (err) {
        thrown = err;
      }
      assert.ok(thrown instanceof Error);

      assert.throws(() => call.init.onerror?.(thrown));
      assert.equal(timersScheduled, 0, `status ${status} must not schedule retries`);
      assert.equal(call.init.signal?.aborted, true);

      client.disconnect();
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
  }
});

test("SSE integrates with connection monitor: 503 does not mark reachable, TypeError marks unreachable", async () => {
  reportUnreachable();
  assert.equal(readConnection().status, "server-down");

  const fake = createFakeEventSource();
  const client = new SseTransportClient({
    baseUrl: "http://example.test",
    eventSourceFn: fake.fn,
  });

  client.setMonitoredRoutes([7]);
  const call = fake.calls[0];

  await assert.rejects(
    async () => call.init.onopen?.(new Response("down", { status: 503 }))
  );
  assert.equal(readConnection().status, "server-down");

  await call.init.onopen?.(
    new Response(null, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })
  );
  assert.equal(readConnection().status, "online");

  assert.throws(() => call.init.onerror?.(new TypeError("Failed to fetch")));
  assert.equal(readConnection().status, "server-down");

  client.disconnect();
});

test("setMonitoredRoutes explicitly resets failureCount and fallback state", () => {
  const fake = createFakeEventSource();
  const client = new SseTransportClient({
    baseUrl: "http://example.test",
    eventSourceFn: fake.fn,
    random: () => 0,
  });

  client.setMonitoredRoutes([10]);
  const call1 = fake.calls[0];
  for (let i = 0; i < 3; i++) {
    try {
      call1.init.onerror?.(new Error("fail"));
    } catch {
      // Expected rethrow
    }
  }
  assert.equal(client.isFallback, true);

  client.setMonitoredRoutes([20]);
  assert.equal(client.isFallback, false);
  assert.equal(fake.calls.length, 2);
  assert.equal(fake.calls[1].url, "http://example.test/api/monitor/sse/20");

  client.disconnect();
});

/** Plays a server that answers every attempt the same way and counts the attempts made in the given minutes. */
async function attemptsIn(minutes: number, t: test.TestContext, answer: (init: FetchEventSourceInit) => Promise<void>) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const client = new SseTransportClient({
    baseUrl: "http://example.test",
    eventSourceFn: async (_input, init) => {
      attempts += 1;
      await answer(init);
    },
    random: () => 0,
  });
  client.setMonitoredRoutes([10]);
  for (let second = 0; second < minutes * 60; second += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1000);
  }
  const { isFallback } = client;
  client.disconnect();
  return { attempts, isFallback };
}

const accepted = () =>
  new Response(null, { status: 200, headers: { "content-type": "text/event-stream" } });

test("a stream accepted and closed without data backs off and falls back to polling", async (t) => {
  // What the server does when it cannot follow the line: 200, one error event, end.
  const { attempts, isFallback } = await attemptsIn(10, t, async (init) => {
    await init.onopen?.(accepted());
    init.onmessage?.({ id: "", event: "error", data: '{"identifier":"10","error":"Linha indisponível agora."}' });
    init.onclose?.();
  });
  assert.equal(isFallback, true);
  assert.ok(attempts <= 16, `${attempts} attempts in ten minutes`);
});

test("a server that refuses the stream is not asked more than about once a minute", async (t) => {
  const { attempts, isFallback } = await attemptsIn(10, t, async (init) => {
    try {
      await init.onopen?.(new Response("busy", { status: 503 }));
    } catch (error) {
      init.onerror?.(error);
    }
  });
  assert.equal(isFallback, true);
  assert.ok(attempts <= 16, `${attempts} attempts in ten minutes`);
});

test("a stream that goes silent is replaced, and one with heartbeats is kept", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fake = createFakeEventSource();
  const client = new SseTransportClient({ baseUrl: "http://example.test", eventSourceFn: fake.fn, random: () => 0 });
  client.setMonitoredRoutes([10]);
  await fake.calls[0].init.onopen?.(accepted());

  // The server writes a comment every 15 s, which arrives as a message without data.
  for (let i = 0; i < 8; i += 1) {
    t.mock.timers.tick(15_000);
    fake.calls[0].init.onmessage?.({ id: "", event: "", data: "" });
  }
  assert.equal(fake.calls.length, 1);

  // The phone loses the signal without the connection being closed.
  t.mock.timers.tick(45_000);
  assert.equal(fake.calls[0].init.signal?.aborted, true);
  t.mock.timers.tick(2_000);
  assert.equal(fake.calls.length, 2);
  assert.equal(client.isFallback, true);

  client.setMonitoredRoutes([]);
  t.mock.timers.tick(600_000);
  assert.equal(fake.calls.length, 2);
});
