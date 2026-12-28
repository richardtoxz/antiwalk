import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CachedSource,
  createManagedByteStore,
  rangeCacheKey,
  type ByteStore,
  type RangeBackingStore,
  type RangeMeta,
  type StoredRange,
} from '../lib/map/cached-source.ts';

function memoryStore(): ByteStore & { map: Map<string, StoredRange> } {
  const map = new Map<string, StoredRange>();
  return {
    map,
    get: async (key) => map.get(key),
    set: async (key, value) => { map.set(key, value); },
    clear: async () => { map.clear(); },
  };
}

function fakeNetwork(etag = 'v1', key = 'https://example.test/df.pmtiles', fillByte?: number) {
  const calls: string[] = [];
  let online = true;
  let currentEtag = etag;
  let hang = false;
  let delayMs = 0;
  return {
    calls,
    setOnline: (value: boolean) => { online = value; },
    setEtag: (value: string) => { currentEtag = value; },
    setHang: (value: boolean) => { hang = value; },
    setDelay: (ms: number) => { delayMs = ms; },
    source: {
      getKey: () => key,
      getBytes: async (offset: number, length: number, signal?: AbortSignal) => {
        calls.push(`${offset}:${length}`);
        if (hang) {
          return new Promise<{ data: ArrayBuffer; etag?: string }>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('Aborted')), { once: true });
          });
        }
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        if (!online) throw new TypeError('Failed to fetch');
        const bytes = fillByte === undefined
          ? new Uint8Array([offset % 256, length % 256])
          : new Uint8Array([fillByte, offset % 256]);
        return { data: bytes.buffer, etag: currentEtag };
      },
    },
  };
}

interface FakeBacking extends RangeBackingStore {
  ranges: Map<string, StoredRange>;
  meta: Map<string, RangeMeta>;
  putMetaCalls: number;
  putRangeCalls: number;
  deleteCalls: string[][];
  failNextPutWithQuota: boolean;
}

function createFakeBacking(): FakeBacking {
  const ranges = new Map<string, StoredRange>();
  const meta = new Map<string, RangeMeta>();
  const backing: FakeBacking = {
    ranges,
    meta,
    putMetaCalls: 0,
    putRangeCalls: 0,
    deleteCalls: [],
    failNextPutWithQuota: false,
    async getRange(key) {
      return ranges.get(key);
    },
    async putRange(key, value, entryMeta, extraTouches) {
      backing.putRangeCalls++;
      if (backing.failNextPutWithQuota) {
        backing.failNextPutWithQuota = false;
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      ranges.set(key, value);
      meta.set(key, entryMeta);
      if (extraTouches) {
        for (const [touchKey, touchMeta] of extraTouches) {
          meta.set(touchKey, touchMeta);
        }
      }
    },
    async putMetas(entries) {
      backing.putMetaCalls++;
      for (const [key, entryMeta] of entries) {
        meta.set(key, entryMeta);
      }
    },
    async getAllMeta() {
      return [...meta.entries()];
    },
    async deleteKeys(keys) {
      backing.deleteCalls.push([...keys]);
      for (const key of keys) {
        ranges.delete(key);
        meta.delete(key);
      }
    },
    async clearAll() {
      ranges.clear();
      meta.clear();
    },
  };
  return backing;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const rangeBytes = (size: number, fill = 1): StoredRange => ({ data: new Uint8Array(size).fill(fill).buffer, etag: 'v1' });

test('ranges are fetched once and then served from the store', async () => {
  const store = memoryStore();
  const net = fakeNetwork();
  const source = new CachedSource('https://example.test/df.pmtiles', store, net.source);
  await source.getBytes(1000, 50);
  await flush();
  await source.getBytes(1000, 50);
  assert.deepEqual(net.calls, ['1000:50']);
  assert.equal(store.map.size, 1);
});

test('offline, stored header and tiles keep the map working', async () => {
  const store = memoryStore();
  const net = fakeNetwork();
  const source = new CachedSource('https://example.test/df.pmtiles', store, net.source);
  await source.getBytes(0, 16384);
  await source.getBytes(2000, 10);
  await flush();
  net.setOnline(false);
  const header = await source.getBytes(0, 16384);
  assert.deepEqual([...new Uint8Array(header.data)], [0, 0]);
  await source.getBytes(2000, 10);
  await assert.rejects(source.getBytes(3000, 10), TypeError);
});

test('a new archive version clears the old ranges', async () => {
  const url = 'https://example.test/df.pmtiles';
  const store = memoryStore();
  const net = fakeNetwork('v1', url);
  const source = new CachedSource(url, store, net.source);
  await source.getBytes(0, 16384);
  await source.getBytes(2000, 10);
  await flush();
  net.setEtag('v2');
  await source.getBytes(0, 16384);
  await flush();
  const headerKey = rangeCacheKey(url, 0, 16384);
  assert.deepEqual([...store.map.keys()], [headerKey]);
  assert.equal(store.map.get(headerKey)?.etag, 'v2');
});

test('a new visit starts from the stored header without waiting, and still finds a new archive', async () => {
  const url = 'https://example.test/df.pmtiles';
  const store = memoryStore();
  const net = fakeNetwork('v1', url, 77);
  const visit = () => new CachedSource(url, store, net.source, { headerTimeoutMs: 25 });
  const first = visit();
  await first.getBytes(0, 16384);
  await first.getBytes(2000, 10);
  await flush();

  net.setHang(true);
  const started = performance.now();
  const header = await visit().getBytes(0, 16384);
  assert.equal(header.etag, 'v1');
  assert.ok(performance.now() - started < 20);
  await new Promise((resolve) => setTimeout(resolve, 40));

  net.setHang(false);
  net.setEtag('v2');
  const next = visit();
  assert.equal((await next.getBytes(0, 16384)).etag, 'v1');
  await flush();
  assert.deepEqual([...store.map.keys()], [rangeCacheKey(url, 0, 16384)]);
  // PMTiles reads it again after a tile answered with another ETag.
  assert.equal((await next.getBytes(0, 16384)).etag, 'v2');
});

test('stored data survives the original buffer being detached', async () => {
  const url = 'https://example.test/df.pmtiles';
  const store = memoryStore();
  const net = fakeNetwork('v1', url);
  const source = new CachedSource(url, store, net.source);
  const response = await source.getBytes(500, 20);
  structuredClone(response.data, { transfer: [response.data] });
  await flush();
  assert.equal(store.map.get(rangeCacheKey(url, 500, 20))?.data.byteLength, 2);
});

test('two archives sharing one store are isolated by URL', async () => {
  const store = memoryStore();
  const urlA = 'https://cdn-a.test/df.pmtiles';
  const urlB = 'https://cdn-b.test/df.pmtiles';
  const netA = fakeNetwork('v1', urlA, 11);
  const netB = fakeNetwork('v1', urlB, 22);
  const sourceA = new CachedSource(urlA, store, netA.source);
  const sourceB = new CachedSource(urlB, store, netB.source);

  const firstA = await sourceA.getBytes(1000, 50);
  const firstB = await sourceB.getBytes(1000, 50);
  await flush();

  netA.setOnline(false);
  netB.setOnline(false);

  const cachedA = await sourceA.getBytes(1000, 50);
  const cachedB = await sourceB.getBytes(1000, 50);
  assert.deepEqual([...new Uint8Array(firstA.data)], [11, 1000 % 256]);
  assert.deepEqual([...new Uint8Array(firstB.data)], [22, 1000 % 256]);
  assert.deepEqual([...new Uint8Array(cachedA.data)], [11, 1000 % 256]);
  assert.deepEqual([...new Uint8Array(cachedB.data)], [22, 1000 % 256]);
  assert.equal(store.map.size, 2);
});

test('stale in-flight writes from an old archive version are ignored after ETag clear', async () => {
  const url = 'https://example.test/df.pmtiles';
  const store = memoryStore();
  const net = fakeNetwork('v1', url);
  const source = new CachedSource(url, store, net.source);
  await source.getBytes(0, 16384);
  await flush();

  // Start a slow v1 range fetch before the header invalidates the store.
  net.setDelay(30);
  const slowOldRange = source.getBytes(4096, 64);

  // Immediately discover v2 header and clear the store while slowOldRange is still in flight.
  net.setDelay(0);
  net.setEtag('v2');
  await source.getBytes(0, 16384);
  await slowOldRange;
  await flush();

  assert.equal(store.map.has(rangeCacheKey(url, 4096, 64)), false);
  assert.equal(store.map.get(rangeCacheKey(url, 0, 16384))?.etag, 'v2');
});

test('header request timeout falls back immediately to cached header under lie-fi', async () => {
  const url = 'https://example.test/df.pmtiles';
  const store = memoryStore();
  const net = fakeNetwork('v1', url, 77);
  const source = new CachedSource(url, store, net.source, { headerTimeoutMs: 25 });

  await source.getBytes(0, 16384);
  await flush();

  net.setHang(true);
  const fallback = await source.getBytes(0, 16384);
  assert.deepEqual([...new Uint8Array(fallback.data)], [77, 0]);

  // Without cached header, a timed-out header request rejects.
  const emptySource = new CachedSource(url, memoryStore(), net.source, { headerTimeoutMs: 20 });
  await assert.rejects(emptySource.getBytes(0, 16384), /timed out/i);

  // Explicit caller abort is still propagated instead of silently returning cached bytes.
  const abortController = new AbortController();
  abortController.abort(new Error('caller cancelled'));
  await assert.rejects(source.getBytes(0, 16384, abortController.signal), /caller cancelled/);
});

test('managed byte store enforces maxBytes cap by evicting least recently used entries', async () => {
  const backing = createFakeBacking();
  const store = createManagedByteStore(backing, { maxEntries: 100, maxBytes: 250, touchFlushMs: 10000 });

  await store.set('a', rangeBytes(100, 1));
  await new Promise((r) => setTimeout(r, 5));
  await store.set('b', rangeBytes(100, 2));
  await new Promise((r) => setTimeout(r, 5));
  // Reading 'a' refreshes its LRU timestamp in memory so 'b' becomes the oldest.
  const readA = await store.get('a');
  assert.ok(readA);
  // No immediate metadata write on get():
  assert.equal(backing.putMetaCalls, 0);

  await new Promise((r) => setTimeout(r, 5));
  await store.set('c', rangeBytes(100, 3));

  // Total 300 > 250: 'b' (oldest) is evicted while recently read 'a' and new 'c' stay.
  assert.equal(backing.ranges.has('b'), false);
  assert.equal(backing.ranges.has('a'), true);
  assert.equal(backing.ranges.has('c'), true);
  assert.equal(backing.meta.has('b'), false);
});

test('managed byte store debounces read-touch metadata writes and flushes on demand', async () => {
  const backing = createFakeBacking();
  const store = createManagedByteStore(backing, { maxEntries: 50, maxBytes: 1024, touchFlushMs: 5000 });

  await store.set('k1', rangeBytes(32));
  await store.get('k1');
  await store.get('k1');
  await store.get('k1');
  assert.equal(backing.putMetaCalls, 0);

  await store.flushTouches();
  assert.equal(backing.putMetaCalls, 1);
});

test('managed byte store recovers from QuotaExceededError by pruning oldest entries and retrying', async () => {
  const backing = createFakeBacking();
  const store = createManagedByteStore(backing, { maxEntries: 100, maxBytes: 10000, touchFlushMs: 5000 });

  await store.set('old-1', rangeBytes(100));
  await new Promise((r) => setTimeout(r, 5));
  await store.set('old-2', rangeBytes(100));
  await new Promise((r) => setTimeout(r, 5));
  await store.set('old-3', rangeBytes(100));

  backing.failNextPutWithQuota = true;
  await store.set('new-item', rangeBytes(120));

  assert.equal(backing.ranges.has('new-item'), true);
  assert.equal(backing.ranges.has('old-1'), false);
  assert.ok(backing.deleteCalls.length >= 1);
});

test('managed byte store runs lazy startup prune when pre-populated over byte budget', async () => {
  const backing = createFakeBacking();
  backing.ranges.set('stale-1', rangeBytes(150));
  backing.meta.set('stale-1', { usedAt: 100, bytes: 150 });
  backing.ranges.set('stale-2', rangeBytes(150));
  backing.meta.set('stale-2', { usedAt: 200, bytes: 150 });

  const store = createManagedByteStore(backing, { maxEntries: 10, maxBytes: 200, touchFlushMs: 5000 });
  await store.set('fresh', rangeBytes(50));

  assert.equal(backing.ranges.has('stale-1'), false);
  assert.equal(backing.ranges.has('stale-2'), true);
  assert.equal(backing.ranges.has('fresh'), true);
});
