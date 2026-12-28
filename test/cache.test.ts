import test from "node:test";
import assert from "node:assert/strict";
import {
  createCache,
  isValidCache,
  type CacheStore,
} from "../lib/transport/cache.ts";

function createMemoryPersistentStore(): CacheStore & {
  map: Map<string, unknown>;
  deleted: string[];
  quotaOnce: boolean;
} {
  const map = new Map<string, unknown>();
  const deleted: string[] = [];
  const store = {
    map,
    deleted,
    quotaOnce: false,
    async get<T>(key: string): Promise<T | undefined> {
      return map.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      if (store.quotaOnce) {
        store.quotaOnce = false;
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      map.set(key, value);
    },
    async del(key: string): Promise<void> {
      deleted.push(key);
      map.delete(key);
    },
    async keys(): Promise<IDBValidKey[]> {
      return [...map.keys()];
    },
  };
  return store;
}

test("promoting from persistent storage preserves original expiresAt without extending TTL", async () => {
  let now = 1000;
  const store = createMemoryPersistentStore();
  // Stored entry expires at t = 1500
  store.map.set("bus:lines:v1", { data: ["0.110"], expiresAt: 1500 });

  const cache = createCache({ store, now: () => now });
  let producerCalls = 0;

  // Read at t = 1400 with ttlMs = 60_000: must hit persistent cache and keep expiresAt = 1500.
  now = 1400;
  const first = await cache.getOrSetCache("bus:lines:v1", 60_000, async () => {
    producerCalls += 1;
    return ["fresh"];
  });
  assert.deepEqual(first, ["0.110"]);
  assert.equal(producerCalls, 0);

  // At t = 1501, the promoted memory entry must be expired (NOT extended to 61_400!).
  now = 1501;
  const second = await cache.getOrSetCache("bus:lines:v1", 60_000, async () => {
    producerCalls += 1;
    return ["fresh"];
  });
  assert.deepEqual(second, ["fresh"]);
  assert.equal(producerCalls, 1);
  assert.ok(store.deleted.includes("bus:lines:v1"));
});

test("corrupted or expired persistent entries are discarded and deleted", async () => {
  const now = 10_000;
  assert.equal(isValidCache({ data: 1, expiresAt: now + 10 }, now), true);
  assert.equal(isValidCache({ data: undefined, expiresAt: now + 10 }, now), false);
  assert.equal(isValidCache({ expiresAt: now + 10 }, now), false);
  assert.equal(isValidCache({ data: 1, expiresAt: Number.POSITIVE_INFINITY }, now), false);
  assert.equal(isValidCache({ data: 1, expiresAt: Number.NaN }, now), false);
  assert.equal(isValidCache({ data: 1, expiresAt: now }, now), false);
  assert.equal(isValidCache(null, now), false);

  const store = createMemoryPersistentStore();
  store.map.set("corrupt:1", { expiresAt: now + 5000 }); // missing data
  store.map.set("corrupt:2", { data: "x", expiresAt: Number.NaN });
  store.map.set("expired:1", { data: "old", expiresAt: now - 1 });

  const cache = createCache({ store, now: () => now });

  for (const key of ["corrupt:1", "corrupt:2", "expired:1"]) {
    let calls = 0;
    const value = await cache.getOrSetCache(key, 1000, async () => {
      calls += 1;
      return `fresh:${key}`;
    });
    assert.equal(value, `fresh:${key}`);
    assert.equal(calls, 1);
    assert.ok(store.deleted.includes(key));
  }
});

test("concurrent getOrSetCache calls for the same key are deduplicated via inFlight", async () => {
  const store = createMemoryPersistentStore();
  const cache = createCache({ store, now: () => 1000 });

  let producerCalls = 0;
  let resolveFetch!: (value: string) => void;
  const producer = () => {
    producerCalls += 1;
    return new Promise<string>((resolve) => {
      resolveFetch = resolve;
    });
  };

  const p1 = cache.getOrSetCache("dedup:key", 5000, producer);
  const p2 = cache.getOrSetCache("dedup:key", 5000, producer);
  const p3 = cache.getOrSetCache("dedup:key", 5000, producer);

  // Let persistent lookup microtask settle so producer starts.
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(producerCalls, 1);

  resolveFetch("shared-payload");
  const results = await Promise.all([p1, p2, p3]);
  assert.deepEqual(results, ["shared-payload", "shared-payload", "shared-payload"]);
  assert.equal(producerCalls, 1);

  // Rejected producer does not poison inFlight; subsequent call retries cleanly.
  let failOnce = true;
  await assert.rejects(
    () =>
      cache.getOrSetCache("retry:key", 5000, async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("transient");
        }
        return "ok";
      }),
    /transient/
  );
  const recovered = await cache.getOrSetCache("retry:key", 5000, async () => "ok");
  assert.equal(recovered, "ok");
});

test("memory cache enforces LRU cap, handles QuotaExceededError, and invalidates prefixes", async () => {
  let now = 5000;
  const store = createMemoryPersistentStore();
  store.map.set("stale:old", { data: "x", expiresAt: 1000 });

  const cache = createCache({ store, maxMemoryEntries: 2, now: () => now });
  await cache.writeCacheEntry("bus:1", "a", 5000);
  await cache.writeCacheEntry("bus:2", "b", 5000);

  // QuotaExceededError triggers eviction of expired persistent entries and retries write.
  store.quotaOnce = true;
  await cache.writeCacheEntry("metro:1", "c", 5000);

  assert.equal(cache.getMemoryCacheSize(), 2);
  assert.equal(store.map.has("stale:old"), false);
  assert.equal(store.map.has("metro:1"), true);

  await cache.invalidateCachePrefix("bus:");
  assert.equal(await cache.readCacheEntry("bus:1"), null);
  assert.equal(await cache.readCacheEntry("bus:2"), null);
  assert.equal((await cache.readCacheEntry<string>("metro:1"))?.data, "c");

  cache.clearMemoryCache();
  assert.equal(cache.getMemoryCacheSize(), 0);
  now += 100;
});
