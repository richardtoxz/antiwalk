// A PMTiles source that keeps every byte range it has fetched, so map areas already seen
// keep working without a connection.
import { FetchSource, type RangeResponse, type Source } from "pmtiles";

export interface StoredRange {
  data: ArrayBuffer;
  etag?: string;
}

export interface ByteStore {
  get(key: string): Promise<StoredRange | undefined>;
  set(key: string, value: StoredRange): Promise<void>;
  clear(): Promise<void>;
}

export interface CachedSourceOptions {
  /** Timeout in ms for network-first header fetches (offset === 0) before falling back to cache. */
  headerTimeoutMs?: number;
}

export interface RangeMeta {
  usedAt: number;
  bytes: number;
}

export interface RangeBackingStore {
  getRange(key: string): Promise<StoredRange | undefined>;
  putRange(key: string, value: StoredRange, meta: RangeMeta, extraTouches?: readonly [string, RangeMeta][]): Promise<void>;
  putMetas(entries: readonly [string, RangeMeta][]): Promise<void>;
  getAllMeta(): Promise<[string, RangeMeta][]>;
  deleteKeys(keys: readonly string[]): Promise<void>;
  clearAll(): Promise<void>;
}

export interface ByteStoreOptions {
  maxEntries?: number;
  maxBytes?: number;
  touchFlushMs?: number;
}

export interface ManagedByteStore extends ByteStore {
  flushTouches(): Promise<void>;
  prune(extraFreeBytes?: number): Promise<void>;
}

export const DEFAULT_MAX_ENTRIES = 3000;
export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
export const DEFAULT_HEADER_TIMEOUT_MS = 6000;
export const DEFAULT_TOUCH_FLUSH_MS = 5000;

const DB_NAME = "antiwalk-map";
const DB_VERSION = 2;
const RANGES_STORE = "ranges";
const META_STORE = "meta";
const LEGACY_USED_DB_NAME = "antiwalk-map-used";

const quietly = <T>(promise: Promise<T>) => promise.catch(() => undefined);

/** Scopes every stored byte range by archive URL so changing NEXT_PUBLIC_MAP_TILES_URL never collides. */
export function rangeCacheKey(url: string, offset: number, length: number): string {
  return `${url}|${offset}:${length}`;
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; code?: number };
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

export class CachedSource implements Source {
  private readonly url: string;
  private readonly store: ByteStore;
  private readonly inner: Source;
  private readonly headerTimeoutMs: number;
  private epoch = 0;
  private clearPromise: Promise<void> | null = null;
  private opened = false;

  constructor(url: string, store: ByteStore, inner?: Source, options: CachedSourceOptions = {}) {
    this.url = url;
    this.store = store;
    this.inner = inner ?? new FetchSource(url);
    this.headerTimeoutMs = options.headerTimeoutMs ?? DEFAULT_HEADER_TIMEOUT_MS;
  }

  getKey(): string {
    return this.url;
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const key = rangeCacheKey(this.url, offset, length);

    // The first read of a visit answers with the stored header, so the map does not wait for the network, and looks
    // for a new archive meanwhile. PMTiles only reads the header again when it finds out that the archive changed.
    if (offset === 0 && !this.opened) {
      this.opened = true;
      const stored = await quietly(this.store.get(key));
      if (stored) {
        void quietly(this.getBytes(offset, length));
        return { data: stored.data, etag: stored.etag };
      }
    }
    const requestEpoch = this.epoch;

    // The header is read network-first with a bounded timeout: a new archive (different ETag)
    // invalidates every stored range, while lie-fi falls back to the cached header quickly.
    if (offset === 0) {
      let timedOut = false;
      try {
        const fresh = await this.fetchHeaderWithTimeout(offset, length, signal, etag, () => {
          timedOut = true;
        });
        if (this.clearPromise) await this.clearPromise;
        const previous = await quietly(this.store.get(key));
        if (previous?.etag && fresh.etag && previous.etag !== fresh.etag) {
          this.epoch++;
          const clearing = quietly(this.store.clear()).then(() => undefined);
          this.clearPromise = clearing;
          await clearing;
          if (this.clearPromise === clearing) this.clearPromise = null;
          this.remember(key, fresh, this.epoch);
        } else {
          this.remember(key, fresh, requestEpoch);
        }
        return fresh;
      } catch (error) {
        if (signal?.aborted && !timedOut) throw error;
        const stored = await quietly(this.store.get(key));
        if (stored) return { data: stored.data, etag: stored.etag };
        throw error;
      }
    }

    if (this.clearPromise) await this.clearPromise;
    const stored = await quietly(this.store.get(key));
    if (stored && (!etag || !stored.etag || stored.etag === etag)) {
      return { data: stored.data, etag: stored.etag };
    }
    const fresh = await this.inner.getBytes(offset, length, signal, etag);
    this.remember(key, fresh, requestEpoch);
    return fresh;
  }

  private async fetchHeaderWithTimeout(
    offset: number,
    length: number,
    signal: AbortSignal | undefined,
    etag: string | undefined,
    onTimeout: () => void,
  ): Promise<RangeResponse> {
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Aborted");
    }
    if (!Number.isFinite(this.headerTimeoutMs) || this.headerTimeoutMs <= 0) {
      return this.inner.getBytes(offset, length, signal, etag);
    }

    const controller = new AbortController();
    const forwardAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", forwardAbort, { once: true });

    let timer: ReturnType<typeof setTimeout> | null = null;
    const innerPromise = this.inner.getBytes(offset, length, controller.signal, etag);
    // Avoid unhandled rejection if the timeout rejects first and the inner fetch rejects later.
    void innerPromise.catch(() => undefined);

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout();
        const timeoutError = new Error(`PMTiles header fetch timed out after ${this.headerTimeoutMs}ms`);
        controller.abort(timeoutError);
        reject(timeoutError);
      }, this.headerTimeoutMs);
    });

    try {
      return await Promise.race([innerPromise, timeoutPromise]);
    } finally {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", forwardAbort);
    }
  }

  private remember(key: string, response: RangeResponse, expectedEpoch: number) {
    // Copied now: the map hands the original buffer to its worker, which detaches it.
    const data = response.data.slice(0);
    const etag = response.etag;
    void (async () => {
      if (this.clearPromise) await this.clearPromise;
      if (this.epoch !== expectedEpoch) return;
      await quietly(this.store.set(key, { data, etag }));
    })();
  }
}

/**
 * Wraps a single-DB backing store with LRU entry + byte caps, debounced read-touch writes,
 * lazy startup pruning, and QuotaExceededError -> prune -> retry recovery.
 */
export function createManagedByteStore(
  backing: RangeBackingStore,
  options: ByteStoreOptions = {},
): ManagedByteStore {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const touchFlushMs = options.touchFlushMs ?? DEFAULT_TOUCH_FLUSH_MS;

  const pendingTouches = new Map<string, RangeMeta>();
  const protectedKeys = new Set<string>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let initPrunePromise: Promise<void> | null = null;
  let pruneInFlight: Promise<void> | null = null;
  let writesSincePrune = 0;
  let approxEntries = 0;
  let approxBytes = 0;
  let hasStats = false;

  const cancelFlushTimer = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const flushTouches = async (): Promise<void> => {
    cancelFlushTimer();
    if (pendingTouches.size === 0) return;
    const batch = [...pendingTouches.entries()];
    pendingTouches.clear();
    await backing.putMetas(batch);
  };

  const scheduleTouchFlush = () => {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void quietly(flushTouches());
    }, touchFlushMs);
    if (typeof flushTimer === "object" && flushTimer !== null && "unref" in flushTimer) {
      (flushTimer as { unref?: () => void }).unref?.();
    }
  };

  const runPrune = async (extraFreeBytes = 0): Promise<void> => {
    const allMeta = await backing.getAllMeta();
    const merged = new Map<string, RangeMeta>(allMeta);
    for (const [key, meta] of pendingTouches) {
      const existing = merged.get(key);
      if (!existing || meta.usedAt > existing.usedAt) {
        merged.set(key, meta);
      }
    }

    let totalBytes = 0;
    for (const meta of merged.values()) totalBytes += meta.bytes;
    let totalEntries = merged.size;
    const targetBytes = extraFreeBytes > 0
      ? Math.min(maxBytes, Math.max(0, totalBytes - Math.max(extraFreeBytes, Math.ceil(totalBytes * 0.25))))
      : maxBytes;

    if (totalEntries <= maxEntries && totalBytes <= targetBytes) {
      approxEntries = totalEntries;
      approxBytes = totalBytes;
      hasStats = true;
      return;
    }

    const sorted = [...merged.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt);
    const toDelete: string[] = [];
    for (const [key, meta] of sorted) {
      if (totalEntries <= maxEntries && totalBytes <= targetBytes) break;
      if (protectedKeys.has(key)) continue;
      toDelete.push(key);
      totalEntries--;
      totalBytes = Math.max(0, totalBytes - meta.bytes);
    }

    if (toDelete.length > 0) {
      await backing.deleteKeys(toDelete);
      for (const key of toDelete) pendingTouches.delete(key);
    }

    approxEntries = totalEntries;
    approxBytes = totalBytes;
    hasStats = true;
  };

  const prune = async (extraFreeBytes = 0): Promise<void> => {
    if (pruneInFlight) {
      await quietly(pruneInFlight);
      if (extraFreeBytes <= 0) return;
    }
    const task = runPrune(extraFreeBytes);
    pruneInFlight = task;
    try {
      await task;
    } finally {
      if (pruneInFlight === task) pruneInFlight = null;
    }
  };

  const ensureInitPrune = () => {
    if (!initPrunePromise) {
      initPrunePromise = quietly(prune()).then(() => undefined);
    }
    return initPrunePromise;
  };

  return {
    async get(key) {
      void ensureInitPrune();
      const value = await backing.getRange(key);
      if (value) {
        pendingTouches.set(key, { usedAt: Date.now(), bytes: value.data.byteLength });
        scheduleTouchFlush();
      } else {
        pendingTouches.delete(key);
      }
      return value;
    },

    async set(key, value) {
      await ensureInitPrune();
      const bytes = value.data.byteLength;
      const meta: RangeMeta = { usedAt: Date.now(), bytes };
      // Flush any buffered read-touches alongside this write in the same transaction.
      cancelFlushTimer();
      pendingTouches.delete(key);
      const touches = pendingTouches.size > 0 ? [...pendingTouches.entries()] : undefined;
      pendingTouches.clear();

      protectedKeys.add(key);
      try {
        try {
          await backing.putRange(key, value, meta, touches);
        } catch (error) {
          if (!isQuotaExceededError(error)) throw error;
          const freeAtLeast = Math.max(bytes * 2, 1);
          await prune(freeAtLeast);
          await backing.putRange(key, value, meta);
        }

        if (hasStats) {
          approxEntries++;
          approxBytes += bytes;
        }
        writesSincePrune++;
        if (
          !hasStats ||
          approxEntries > maxEntries ||
          approxBytes > maxBytes ||
          writesSincePrune >= 25
        ) {
          writesSincePrune = 0;
          await prune();
        }
      } finally {
        protectedKeys.delete(key);
      }
    },

    async clear() {
      cancelFlushTimer();
      pendingTouches.clear();
      approxEntries = 0;
      approxBytes = 0;
      hasStats = true;
      writesSincePrune = 0;
      initPrunePromise = Promise.resolve();
      await backing.clearAll();
    },

    flushTouches,
    prune,
  };
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

function openMapDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RANGES_STORE)) {
        db.createObjectStore(RANGES_STORE);
      } else if (event.oldVersion === 1 && request.transaction) {
        // Drop legacy v1 entries that lacked byte/LRU metadata in this DB.
        request.transaction.objectStore(RANGES_STORE).clear();
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    request.onsuccess = () => {
      try {
        indexedDB.deleteDatabase(LEGACY_USED_DB_NAME);
      } catch {
        // Cleanup of legacy v1 database is best-effort.
      }
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error("Failed to open map IndexedDB"));
  });
}

function createIdbBacking(db: IDBDatabase): RangeBackingStore {
  return {
    async getRange(key) {
      const tx = db.transaction(RANGES_STORE, "readonly");
      return idbRequest<StoredRange | undefined>(tx.objectStore(RANGES_STORE).get(key));
    },

    async putRange(key, value, meta, extraTouches) {
      const tx = db.transaction([RANGES_STORE, META_STORE], "readwrite");
      tx.objectStore(RANGES_STORE).put(value, key);
      const metaStore = tx.objectStore(META_STORE);
      metaStore.put(meta, key);
      if (extraTouches) {
        for (const [touchKey, touchMeta] of extraTouches) {
          metaStore.put(touchMeta, touchKey);
        }
      }
      await idbTransactionDone(tx);
    },

    async putMetas(entries) {
      if (entries.length === 0) return;
      const tx = db.transaction(META_STORE, "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      for (const [key, meta] of entries) {
        metaStore.put(meta, key);
      }
      await idbTransactionDone(tx);
    },

    async getAllMeta() {
      const tx = db.transaction(META_STORE, "readonly");
      const store = tx.objectStore(META_STORE);
      const [keys, values] = await Promise.all([
        idbRequest<IDBValidKey[]>(store.getAllKeys()),
        idbRequest<RangeMeta[]>(store.getAll()),
      ]);
      const result: [string, RangeMeta][] = [];
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const value = values[i];
        if (typeof key === "string" && value && Number.isFinite(value.bytes) && Number.isFinite(value.usedAt)) {
          result.push([key, value]);
        }
      }
      return result;
    },

    async deleteKeys(keys) {
      if (keys.length === 0) return;
      const tx = db.transaction([RANGES_STORE, META_STORE], "readwrite");
      const rangesStore = tx.objectStore(RANGES_STORE);
      const metaStore = tx.objectStore(META_STORE);
      for (const key of keys) {
        rangesStore.delete(key);
        metaStore.delete(key);
      }
      await idbTransactionDone(tx);
    },

    async clearAll() {
      const tx = db.transaction([RANGES_STORE, META_STORE], "readwrite");
      tx.objectStore(RANGES_STORE).clear();
      tx.objectStore(META_STORE).clear();
      await idbTransactionDone(tx);
    },
  };
}

/** Single-DB IndexedDB-backed store keeping the most recently used ranges within entry and byte caps. */
export async function createIndexedDbByteStore(
  maxEntriesOrOptions: number | ByteStoreOptions = DEFAULT_MAX_ENTRIES,
  maxBytes = DEFAULT_MAX_BYTES,
): Promise<ByteStore> {
  const options: ByteStoreOptions = typeof maxEntriesOrOptions === "number"
    ? { maxEntries: maxEntriesOrOptions, maxBytes }
    : maxEntriesOrOptions;
  const db = await openMapDatabase();
  return createManagedByteStore(createIdbBacking(db), options);
}
