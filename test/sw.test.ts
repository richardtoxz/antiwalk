import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

const SW_SOURCE = await fs.readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://antiwalk.app";

interface MockRequest {
  url: string;
  method: string;
  mode?: string;
}

interface MockResponse {
  ok: boolean;
  status: number;
  type: string;
  bodyText: string;
  clone: () => MockResponse;
  text: () => Promise<string>;
}

function makeResponse(body: string, init: { status?: number; type?: string } = {}): MockResponse {
  const status = init.status ?? 200;
  const type = init.type ?? "basic";
  const ok = status >= 200 && status < 300;
  const make = (): MockResponse => ({
    ok,
    status,
    type,
    bodyText: body,
    clone: () => make(),
    text: async () => body,
  });
  return make();
}

function normalizeKey(input: string | MockRequest): string {
  const raw = typeof input === "string" ? input : input.url;
  return new URL(raw, ORIGIN).href;
}

interface FakeCacheOptions {
  onPut?: (cacheName: string, key: string) => void;
  onAdd?: (cacheName: string, key: string) => void;
}

class FakeCache {
  readonly name: string;
  readonly entries = new Map<string, MockResponse>();
  private readonly fetchFn: (req: string | MockRequest, init?: RequestInit) => Promise<MockResponse>;
  private readonly options: FakeCacheOptions;

  constructor(
    name: string,
    fetchFn: (req: string | MockRequest, init?: RequestInit) => Promise<MockResponse>,
    options: FakeCacheOptions,
  ) {
    this.name = name;
    this.fetchFn = fetchFn;
    this.options = options;
  }

  async match(request: string | MockRequest): Promise<MockResponse | undefined> {
    const found = this.entries.get(normalizeKey(request));
    return found ? found.clone() : undefined;
  }

  async put(request: string | MockRequest, response: MockResponse): Promise<void> {
    const key = normalizeKey(request);
    this.options.onPut?.(this.name, key);
    this.entries.set(key, response);
  }

  async add(request: string | MockRequest): Promise<void> {
    const key = normalizeKey(request);
    this.options.onAdd?.(this.name, key);
    const response = await this.fetchFn(key);
    if (!response.ok || response.status !== 200) {
      throw new Error(`Cache.add failed with status ${response.status}`);
    }
    await this.put(key, response);
  }

  async keys(): Promise<Array<{ url: string }>> {
    return Array.from(this.entries.keys(), (url) => ({ url }));
  }

  async delete(request: string | MockRequest): Promise<boolean> {
    return this.entries.delete(normalizeKey(request));
  }
}

interface SandboxOptions {
  fetch?: (request: string | MockRequest, init?: RequestInit) => Promise<MockResponse>;
  showNotification?: (title: string, options: NotificationOptions) => Promise<void>;
  windows?: object[];
  openWindow?: (url: string) => Promise<void>;
  indexedDB?: object;
  onOpen?: (name: string) => void;
  onPut?: (cacheName: string, key: string) => void;
  onAdd?: (cacheName: string, key: string) => void;
  initialCaches?: string[];
}

function createSwSandbox(options: SandboxOptions = {}) {
  const fetchImpl =
    options.fetch ??
    (async (req: string | MockRequest) => makeResponse(`ok:${normalizeKey(req)}`, { status: 200 }));

  const store = new Map<string, FakeCache>();
  for (const name of options.initialCaches ?? []) {
    store.set(name, new FakeCache(name, fetchImpl, options));
  }

  const caches = {
    async open(name: string): Promise<FakeCache> {
      options.onOpen?.(name);
      let cache = store.get(name);
      if (!cache) {
        cache = new FakeCache(name, fetchImpl, options);
        store.set(name, cache);
      }
      return cache;
    },
    async keys(): Promise<string[]> {
      return Array.from(store.keys());
    },
    async delete(name: string): Promise<boolean> {
      return store.delete(name);
    },
  };

  let skipWaitingCalled = false;
  let claimCalled = false;
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();
  const clearedTimers = new Set<ReturnType<typeof setTimeout>>();

  const trackedSetTimeout = (fn: () => void, ms?: number) => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, ms);
    activeTimers.add(id);
    return id;
  };
  const trackedClearTimeout = (id: ReturnType<typeof setTimeout>) => {
    activeTimers.delete(id);
    clearedTimers.add(id);
    clearTimeout(id);
  };

  const handlers = new Map<string, (event: unknown) => void>();
  const selfObj = {
    location: { origin: ORIGIN },
    registration: { showNotification: options.showNotification },
    addEventListener(type: string, fn: (event: unknown) => void) {
      handlers.set(type, fn);
    },
    skipWaiting() {
      skipWaitingCalled = true;
    },
    clients: {
      matchAll: async () => options.windows ?? [],
      openWindow: options.openWindow,
      async claim() {
        claimCalled = true;
      },
    },
  };

  vm.runInNewContext(SW_SOURCE, {
    URL,
    Response,
    AbortController,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    caches,
    fetch: fetchImpl,
    indexedDB: options.indexedDB,
    self: selfObj,
  });

  async function dispatchLifecycle(
    type: "install" | "activate" | "push" | "notificationclick",
    init: object = {},
  ): Promise<void> {
    const waitPromises: Promise<unknown>[] = [];
    const handler = handlers.get(type);
    assert.ok(handler, `missing ${type} listener`);
    handler({
      ...init,
      waitUntil(promise: Promise<unknown>) {
        waitPromises.push(promise);
      },
    });
    await Promise.all(waitPromises);
  }

  async function dispatchFetch(request: MockRequest): Promise<{
    intercepted: boolean;
    response: MockResponse | Response | undefined;
    waitUntilPromises: Promise<unknown>[];
  }> {
    const handler = handlers.get("fetch");
    assert.ok(handler, "missing fetch listener");
    let intercepted = false;
    let respondPromise: Promise<MockResponse | Response> | undefined;
    const waitUntilPromises: Promise<unknown>[] = [];

    handler({
      request,
      respondWith(promise: Promise<MockResponse | Response>) {
        intercepted = true;
        respondPromise = promise;
      },
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
    });

    const response = respondPromise ? await respondPromise : undefined;
    return { intercepted, response, waitUntilPromises };
  }

  return {
    store,
    caches,
    dispatchLifecycle,
    dispatchFetch,
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get claimCalled() {
      return claimCalled;
    },
    activeTimers,
    clearedTimers,
  };
}

test("push shows one persistent notification without a window and handles malformed data", async () => {
  const shown: Array<NotificationOptions & { title: string }> = [];
  const sb = createSwSandbox({
    showNotification: async (title, options) => { shown.push({ title, ...options }); },
  });
  const payload = { title: "Desça na próxima parada!", body: "0.110 · Quadra 5", tag: "alight-abc" };
  await sb.dispatchLifecycle("push", { data: { json: () => ({ ...payload, url: "/?linha=0.110" }) } });
  assert.deepEqual(structuredClone(shown), [{ ...payload, renotify: true, icon: "/icon-192x192.png", data: { url: "/?linha=0.110" } }]);
  await sb.dispatchLifecycle("push", { data: { json: () => JSON.parse("{") } });
  assert.equal(shown[1].title, "Antiwalk");
  assert.equal(shown.length, 2);
  assert.equal(sb.store.size, 0);
});

test("boarding push clears just its one-shot receipt and tells the open panel", async () => {
  const id = "abcdefghijklmnopqrstuv";
  const deleted: string[] = [];
  const messages: object[] = [];
  const sb = createSwSandbox({
    windows: [{ postMessage: (data: object) => messages.push({ ...data }) }],
    showNotification: async () => {},
    indexedDB: {
      open(name: string) {
        assert.equal(name, "antiwalk-boarding");
        const tx = {
          oncomplete: () => {},
          objectStore: (key: string) => {
            assert.equal(key, "alerts");
            return { delete: (key: string) => { deleted.push(key); queueMicrotask(tx.oncomplete); } };
          },
        };
        const request = {
          result: { transaction: () => tx, close: () => {} },
          onsuccess: () => {},
        };
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    },
  });
  await sb.dispatchLifecycle("push", { data: { json: () => ({ tag: `board-${id}` }) } });
  assert.deepEqual(deleted, [id]);
  assert.deepEqual(messages, [{ type: "boarding-alert-fired", id }]);
});

test("boarding push still notifies open windows if IndexedDB transaction throws synchronously", async () => {
  const id = "abcdefghijklmnopqrstuv";
  const messages: object[] = [];
  let closed = false;
  const sb = createSwSandbox({
    windows: [{ postMessage: (data: object) => messages.push({ ...data }) }],
    showNotification: async () => {},
    indexedDB: {
      open() {
        const request = {
          result: {
            transaction() { throw new DOMException("Missing store", "NotFoundError"); },
            close() { closed = true; },
          },
          onsuccess: () => {},
        };
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    },
  });
  await sb.dispatchLifecycle("push", { data: { json: () => ({ tag: `board-${id}` }) } });
  assert.equal(closed, true);
  assert.deepEqual(messages, [{ type: "boarding-alert-fired", id }]);
});

test("notification click focuses the app or opens the line of the push, never another address", async () => {
  const calls: string[] = [];
  const windows = [{
    url: `${ORIGIN}/?linha=0.110`,
    focus: async () => calls.push("focus"),
    postMessage: (message: { search: string }) => calls.push(`open ${message.search}`),
  }];
  const sb = createSwSandbox({ windows, openWindow: async (url) => { calls.push(url); } });
  const notification = { close: () => calls.push("close"), data: { url: "https://example.com/" } };
  await sb.dispatchLifecycle("notificationclick", { notification });
  notification.data.url = "/?linha=0.110&sentido=1";
  await sb.dispatchLifecycle("notificationclick", { notification });
  windows.length = 0;
  await sb.dispatchLifecycle("notificationclick", { notification });
  notification.data.url = "https://example.com/";
  await sb.dispatchLifecycle("notificationclick", { notification });
  assert.deepEqual(calls, [
    "close", "open ", "focus",
    "close", "open ?linha=0.110&sentido=1", "focus",
    "close", "/?linha=0.110&sentido=1",
    "close", "/",
  ]);
});

test("install precaches shell and static assets into separated v5 caches", async () => {
  const sb = createSwSandbox({
    fetch: async (req) => {
      const url = normalizeKey(req);
      // Simulate missing favicon.ico; install must still complete and cache the rest.
      if (url.endsWith("/favicon.ico")) return makeResponse("not found", { status: 404 });
      if (url === `${ORIGIN}/`) {
        return makeResponse(`<link href="/_next/static/css/a.css"/><script src="/_next/static/chunks/b.js"></script>
          <script>"static/chunks/x.js",\\"/_next/static/chunks/b.js\\"</script><script src="/_next/static/chunks/gone.js"></script>`);
      }
      if (url.endsWith("/gone.js")) return makeResponse("not found", { status: 404 });
      return makeResponse(`asset:${url}`, { status: 200 });
    },
  });

  await sb.dispatchLifecycle("install");

  assert.equal(sb.skipWaitingCalled, true);
  // The saved page opens offline only with its scripts and styles saved too.
  assert.deepEqual([...(sb.store.get("transporte-df-chunks-v5")?.entries.keys() ?? [])],
    [`${ORIGIN}/_next/static/css/a.css`, `${ORIGIN}/_next/static/chunks/b.js`]);
  const shellCache = sb.store.get("transporte-df-v5");
  const staticCache = sb.store.get("transporte-df-static-v5");
  assert.ok(shellCache?.entries.has(`${ORIGIN}/`));
  assert.ok(staticCache?.entries.has(`${ORIGIN}/manifest.json`));
  assert.ok(staticCache?.entries.has(`${ORIGIN}/icon-192x192.png`));
  assert.equal(staticCache?.entries.has(`${ORIGIN}/favicon.ico`), false);
});

test("activate deletes old transporte-df-* caches while keeping v5 and unrelated caches", async () => {
  const sb = createSwSandbox({
    initialCaches: [
      "transporte-df-v3",
      "transporte-df-v4",
      "transporte-df-map-assets-v1",
      "transporte-df-v5",
      "transporte-df-static-v5",
      "transporte-df-chunks-v5",
      "transporte-df-map-assets-v2",
      "other-app-v1",
    ],
  });

  await sb.dispatchLifecycle("activate");

  assert.equal(sb.claimCalled, true);
  assert.deepEqual(Array.from(sb.store.keys()).sort(), [
    "other-app-v1",
    "transporte-df-chunks-v5",
    "transporte-df-map-assets-v2",
    "transporte-df-static-v5",
    "transporte-df-v5",
  ]);
});

test("navigation online 200 returns response, clears timeout immediately, and persists in background", async () => {
  const sb = createSwSandbox({
    fetch: async () => makeResponse("<html>fresh</html>", { status: 200 }),
  });

  const { intercepted, response, waitUntilPromises } = await sb.dispatchFetch({
    url: `${ORIGIN}/`,
    method: "GET",
    mode: "navigate",
  });

  assert.equal(intercepted, true);
  assert.equal(response?.status, 200);
  assert.equal(await response?.text(), "<html>fresh</html>");
  // Timeout must already be cleared once fetch resolves.
  assert.equal(sb.activeTimers.size, 0);
  assert.ok(sb.clearedTimers.size >= 1);
  // Background persistence scheduled via waitUntil.
  assert.equal(waitUntilPromises.length, 1);
  await Promise.all(waitUntilPromises);

  const cached = await sb.store.get("transporte-df-v5")?.match("/");
  assert.equal(await cached?.text(), "<html>fresh</html>");
});

test("navigation falls back to cached shell on network error and 5xx, or 503 when empty", async () => {
  const sbEmpty = createSwSandbox({
    fetch: async () => {
      throw new Error("offline");
    },
  });
  const emptyRes = await sbEmpty.dispatchFetch({
    url: `${ORIGIN}/`,
    method: "GET",
    mode: "navigate",
  });
  assert.equal(emptyRes.response?.status, 503);
  assert.match(await emptyRes.response!.text(), /offline/i);
  assert.equal(sbEmpty.activeTimers.size, 0);

  let mode: "ok" | "502" | "throw" = "ok";
  const sb = createSwSandbox({
    fetch: async () => {
      if (mode === "ok") return makeResponse("<html>cached-shell</html>", { status: 200 });
      if (mode === "502") return makeResponse("Bad Gateway", { status: 502 });
      throw new Error("network down");
    },
  });

  const first = await sb.dispatchFetch({ url: `${ORIGIN}/`, method: "GET", mode: "navigate" });
  await Promise.all(first.waitUntilPromises);

  mode = "502";
  const on5xx = await sb.dispatchFetch({ url: `${ORIGIN}/`, method: "GET", mode: "navigate" });
  assert.equal(on5xx.response?.status, 200);
  assert.equal(await on5xx.response?.text(), "<html>cached-shell</html>");

  mode = "throw";
  const onError = await sb.dispatchFetch({ url: `${ORIGIN}/`, method: "GET", mode: "navigate" });
  assert.equal(onError.response?.status, 200);
  assert.equal(await onError.response?.text(), "<html>cached-shell</html>");
});

test("QuotaExceededError in cache.put or caches.open never breaks valid online responses", async () => {
  const quotaErr = new DOMException("Storage quota exceeded", "QuotaExceededError");
  const sbPutFail = createSwSandbox({
    onPut: () => {
      throw quotaErr;
    },
    fetch: async () => makeResponse("valid-body", { status: 200 }),
  });

  const navResult = await sbPutFail.dispatchFetch({
    url: `${ORIGIN}/`,
    method: "GET",
    mode: "navigate",
  });
  assert.equal(navResult.response?.status, 200);
  assert.equal(await navResult.response?.text(), "valid-body");
  await Promise.all(navResult.waitUntilPromises);

  const chunkResult = await sbPutFail.dispatchFetch({
    url: `${ORIGIN}/_next/static/chunks/app.js`,
    method: "GET",
    mode: "cors",
  });
  assert.equal(chunkResult.response?.status, 200);
  assert.equal(await chunkResult.response?.text(), "valid-body");
  await Promise.all(chunkResult.waitUntilPromises);

  const sbOpenFail = createSwSandbox({
    onOpen: () => {
      throw quotaErr;
    },
    fetch: async () => makeResponse("still-online", { status: 200 }),
  });

  const openFailRes = await sbOpenFail.dispatchFetch({
    url: `${ORIGIN}/_next/static/chunks/vendor.js`,
    method: "GET",
    mode: "cors",
  });
  assert.equal(openFailRes.response?.status, 200);
  assert.equal(await openFailRes.response?.text(), "still-online");
  await Promise.all(openFailRes.waitUntilPromises);
});

test("206 Partial Content and opaque responses are never stored in cache", async () => {
  const sb = createSwSandbox({
    fetch: async (req) => {
      const url = normalizeKey(req);
      if (url.includes("partial")) return makeResponse("slice", { status: 206 });
      return makeResponse("opaque", { status: 200, type: "opaque" });
    },
  });

  const partial = await sb.dispatchFetch({
    url: `${ORIGIN}/_next/static/chunks/partial.js`,
    method: "GET",
    mode: "cors",
  });
  assert.equal(partial.response?.status, 206);
  await Promise.all(partial.waitUntilPromises);
  assert.equal(sb.store.get("transporte-df-chunks-v5")?.entries.size ?? 0, 0);

  const opaque = await sb.dispatchFetch({
    url: "https://protomaps.github.io/basemaps-assets/fonts/opaque.pbf",
    method: "GET",
    mode: "no-cors",
  });
  assert.equal(opaque.response?.status, 200);
  await Promise.all(opaque.waitUntilPromises);
  assert.equal(sb.store.get("transporte-df-map-assets-v2")?.entries.size ?? 0, 0);
});

test("CHUNK_CACHE evicts oldest entries at MAX_CHUNKS=120 without touching STATIC_ASSETS", async () => {
  const sb = createSwSandbox({
    fetch: async (req) => makeResponse(`body:${normalizeKey(req)}`, { status: 200 }),
  });

  await sb.dispatchLifecycle("install");
  const staticCountBefore = sb.store.get("transporte-df-static-v5")!.entries.size;
  assert.ok(staticCountBefore >= 7);

  for (let i = 0; i < 130; i += 1) {
    const res = await sb.dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/chunk-${i}.js`,
      method: "GET",
      mode: "cors",
    });
    assert.equal(res.intercepted, true);
    await Promise.all(res.waitUntilPromises);
  }

  const chunkCache = sb.store.get("transporte-df-chunks-v5")!;
  assert.equal(chunkCache.entries.size, 120);
  assert.equal(chunkCache.entries.has(`${ORIGIN}/_next/static/chunks/chunk-0.js`), false);
  assert.equal(chunkCache.entries.has(`${ORIGIN}/_next/static/chunks/chunk-9.js`), false);
  assert.equal(chunkCache.entries.has(`${ORIGIN}/_next/static/chunks/chunk-10.js`), true);
  assert.equal(chunkCache.entries.has(`${ORIGIN}/_next/static/chunks/chunk-129.js`), true);

  // STATIC_CACHE must remain completely intact and unaffected by chunk churn.
  const staticCache = sb.store.get("transporte-df-static-v5")!;
  assert.equal(staticCache.entries.size, staticCountBefore);
  assert.equal(staticCache.entries.has(`${ORIGIN}/manifest.json`), true);
  assert.equal(staticCache.entries.has(`${ORIGIN}/icon-512x512.png`), true);
});

test("STATIC_CACHE uses stale-while-revalidate for static assets", async () => {
  let version = 1;
  const sb = createSwSandbox({
    fetch: async () => makeResponse(`manifest-v${version}`, { status: 200 }),
  });

  await sb.dispatchLifecycle("install");
  version = 2;

  const firstRead = await sb.dispatchFetch({
    url: `${ORIGIN}/manifest.json`,
    method: "GET",
    mode: "cors",
  });
  assert.equal(firstRead.intercepted, true);
  // Returns stale cached v1 immediately while revalidating to v2 in background.
  assert.equal(await firstRead.response?.text(), "manifest-v1");
  await Promise.all(firstRead.waitUntilPromises);

  const secondRead = await sb.dispatchFetch({
    url: `${ORIGIN}/manifest.json`,
    method: "GET",
    mode: "cors",
  });
  assert.equal(await secondRead.response?.text(), "manifest-v2");
  await Promise.all(secondRead.waitUntilPromises);
});

test("MAP_ASSETS_CACHE only intercepts protomaps /basemaps-assets/ and caps at 80 entries", async () => {
  const sb = createSwSandbox({
    fetch: async (req) => makeResponse(`map:${normalizeKey(req)}`, { status: 200 }),
  });

  // Same origin host on protomaps.github.io outside /basemaps-assets/ must pass through.
  const outside = await sb.dispatchFetch({
    url: "https://protomaps.github.io/other-repo/file.json",
    method: "GET",
    mode: "cors",
  });
  assert.equal(outside.intercepted, false);

  // Non-GET, /api/, /node_modules/, /@vite, and _rsc must pass through.
  for (const req of [
    { url: `${ORIGIN}/`, method: "POST", mode: "cors" },
    { url: `${ORIGIN}/api/routes`, method: "GET", mode: "cors" },
    { url: `${ORIGIN}/node_modules/maplibre-gl/dist/maplibre-gl.mjs`, method: "GET", mode: "cors" },
    { url: `${ORIGIN}/@vite/client`, method: "GET", mode: "cors" },
    { url: `${ORIGIN}/?_rsc=abc`, method: "GET", mode: "cors" },
  ]) {
    const pass = await sb.dispatchFetch(req);
    assert.equal(pass.intercepted, false, `${req.method} ${req.url}`);
  }

  for (let i = 0; i < 85; i += 1) {
    const res = await sb.dispatchFetch({
      url: `https://protomaps.github.io/basemaps-assets/fonts/font-${i}.pbf`,
      method: "GET",
      mode: "cors",
    });
    assert.equal(res.intercepted, true);
    await Promise.all(res.waitUntilPromises);
  }

  const mapCache = sb.store.get("transporte-df-map-assets-v2")!;
  assert.equal(mapCache.entries.size, 80);
  assert.equal(
    mapCache.entries.has("https://protomaps.github.io/basemaps-assets/fonts/font-0.pbf"),
    false,
  );
  assert.equal(
    mapCache.entries.has("https://protomaps.github.io/basemaps-assets/fonts/font-84.pbf"),
    true,
  );
});
