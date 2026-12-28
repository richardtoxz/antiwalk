import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchJson,
  HttpError,
  NETWORK_ERROR_STATUS,
} from "../lib/transport/http.ts";
import {
  readConnection,
  reportUnreachable,
  resetConnectionForTests,
} from "../lib/transport/connection.ts";

const originalFetch = globalThis.fetch;

function mockFetch(impl: typeof fetch) {
  globalThis.fetch = impl;
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  resetConnectionForTests();
});

test("internal timeout produces HttpError 408", async () => {
  mockFetch((_input, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    });
  });

  await assert.rejects(
    () => fetchJson("/slow", { timeoutMs: 25 }),
    (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 408);
      assert.equal(error.message, "Request timeout");
      return true;
    }
  );
});

test("external AbortSignal rethrows AbortError or custom reason without masking as 408", async () => {
  const controller = new AbortController();
  mockFetch((_input, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
      });
    });
  });

  const promise = fetchJson("/cancel-me", {
    timeoutMs: 5000,
    signal: controller.signal,
  });
  controller.abort();

  await assert.rejects(
    () => promise,
    (error: unknown) => {
      assert.equal(error instanceof HttpError, false);
      assert.ok(error instanceof DOMException);
      assert.equal(error.name, "AbortError");
      return true;
    }
  );

  // Already-aborted signal with custom reason should rethrow the original reason immediately.
  const customReason = new Error("user-cancelled");
  const preAborted = new AbortController();
  preAborted.abort(customReason);
  let called = false;
  mockFetch(async () => {
    called = true;
    return new Response("{}");
  });

  await assert.rejects(
    () => fetchJson("/pre-aborted", { signal: preAborted.signal }),
    (error: unknown) => error === customReason
  );
  assert.equal(called, false);
});

test("200 HTML response (e.g. proxy or captive portal) is rejected as HttpError", async () => {
  mockFetch(async () => {
    return new Response("<html><body>Captive Portal</body></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  });

  await assert.rejects(
    () => fetchJson("/lines"),
    (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 200);
      assert.match(error.message, /Expected JSON response/);
      return true;
    }
  );
});

test("truncated or corrupted JSON response is rejected with clear HttpError", async () => {
  mockFetch(async () => {
    return new Response('{"lines": ["0.110"', {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  await assert.rejects(
    () => fetchJson("/lines"),
    (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 200);
      assert.equal(error.message, "Invalid JSON response");
      return true;
    }
  );
});

test("503 response does not call reportReachable, while 200/404 responses do", async () => {
  reportUnreachable();
  assert.equal(readConnection().status, "server-down");

  mockFetch(async () => {
    return new Response(JSON.stringify({ error: "Upstream unavailable" }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  });

  await assert.rejects(
    () => fetchJson("/routes/1"),
    (error: unknown) => error instanceof HttpError && error.status === 503
  );
  // Connection state must stay server-down instead of oscillating to online.
  assert.equal(readConnection().status, "server-down");

  mockFetch(async () => {
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  });

  await assert.rejects(
    () => fetchJson("/routes/999"),
    (error: unknown) => error instanceof HttpError && error.status === 404
  );
  assert.equal(readConnection().status, "online");
});

test("network TypeError reports unreachable and throws HttpError with status 0", async () => {
  mockFetch(async () => {
    throw new TypeError("Failed to fetch");
  });

  await assert.rejects(
    () => fetchJson("/lines"),
    (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, NETWORK_ERROR_STATUS);
      return true;
    }
  );
  assert.equal(readConnection().status, "server-down");
});

test("a request that times out makes the monitor check whether the server can be reached at all", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let healthy = true;
  const asked: string[] = [];
  mockFetch((input, init) => {
    const path = new URL(String(input)).pathname;
    asked.push(path);
    if (path === "/health" && healthy) return Promise.resolve(new Response("{}"));
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    });
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const timeOut = async () => {
    const answers = Promise.allSettled([fetchJson("/lines"), fetchJson("/alerts")]);
    t.mock.timers.tick(15_000);
    await answers;
    await flush();
  };

  // Slow endpoints, with the server answering.
  await timeOut();
  assert.deepEqual(asked, ["/lines", "/alerts", "/health"]);
  assert.equal(readConnection().status, "online");

  // A connection that died without any event: only the monitor can tell when it is back.
  healthy = false;
  await timeOut();
  t.mock.timers.tick(4_000);
  await flush();
  assert.equal(readConnection().status, "server-down");
  healthy = true;
  t.mock.timers.tick(7_000);
  await flush();
  assert.equal(readConnection().status, "online");
});
