import { del, get, keys, set } from "idb-keyval";

export interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<IDBValidKey[]>;
}

export interface CacheOptions {
  store?: CacheStore | null;
  maxMemoryEntries?: number;
  now?: () => number;
}

export interface CacheReadOptions<T> {
  validate?: (data: unknown) => data is T;
}

const DEFAULT_MAX_MEMORY_ENTRIES = 100;

const browserIdbStore: CacheStore = {
  get: <T>(key: string) => get<T>(key),
  set: (key: string, value: unknown) => set(key, value),
  del: (key: string) => del(key),
  keys: () => keys(),
};

function isQuotaExceededError(error: unknown): boolean {
  if (error instanceof DOMException) {
    return (
      error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED"
    );
  }
  return (
    error instanceof Error &&
    (error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

export function isValidCache<T>(
  entry: unknown,
  now = Date.now()
): entry is CacheEntry<T> {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return false;
  }

  const candidate = entry as Record<string, unknown>;
  return (
    typeof candidate.expiresAt === "number" &&
    Number.isFinite(candidate.expiresAt) &&
    candidate.expiresAt > now &&
    "data" in candidate &&
    candidate.data !== undefined
  );
}

export function createCache(options: CacheOptions = {}) {
  const memoryCache = new Map<string, CacheEntry<unknown>>();
  const inFlight = new Map<string, Promise<unknown>>();
  const maxMemoryEntries = options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES;
  const getNow = options.now ?? (() => Date.now());

  const getStore = (): CacheStore | null => {
    if (options.store !== undefined) {
      return options.store;
    }
    return typeof window === "undefined" ? null : browserIdbStore;
  };

  function setMemoryEntry<T>(key: string, entry: CacheEntry<T>): void {
    if (memoryCache.has(key)) {
      memoryCache.delete(key);
    }
    memoryCache.set(key, entry);

    while (memoryCache.size > maxMemoryEntries) {
      const oldestKey = memoryCache.keys().next().value;
      if (oldestKey === undefined) break;
      memoryCache.delete(oldestKey);
    }
  }

  function getMemoryEntry<T>(
    key: string,
    readOptions?: CacheReadOptions<T>
  ): CacheEntry<T> | null {
    const existing = memoryCache.get(key);
    if (!existing) return null;

    if (
      !isValidCache<T>(existing, getNow()) ||
      (readOptions?.validate && !readOptions.validate(existing.data))
    ) {
      memoryCache.delete(key);
      return null;
    }

    // Refresh LRU order on read.
    memoryCache.delete(key);
    memoryCache.set(key, existing);
    return existing;
  }

  async function evictExpiredPersistentEntries(store: CacheStore): Promise<void> {
    try {
      const allKeys = await store.keys();
      const now = getNow();
      await Promise.allSettled(
        allKeys.map(async (rawKey) => {
          if (typeof rawKey !== "string") return;
          const entry = await store.get<unknown>(rawKey);
          if (entry !== undefined && !isValidCache(entry, now)) {
            await store.del(rawKey);
          }
        })
      );
    } catch {
      // Ignore cleanup failures.
    }
  }

  async function readPersistentEntry<T>(
    key: string,
    readOptions?: CacheReadOptions<T>
  ): Promise<CacheEntry<T> | null> {
    const store = getStore();
    if (!store) return null;

    try {
      const entry = await store.get<unknown>(key);
      if (entry === undefined) {
        return null;
      }

      if (
        !isValidCache<T>(entry, getNow()) ||
        (readOptions?.validate && !readOptions.validate(entry.data))
      ) {
        await store.del(key).catch(() => undefined);
        return null;
      }

      return entry;
    } catch {
      return null;
    }
  }

  async function writePersistentEntry<T>(
    key: string,
    entry: CacheEntry<T>
  ): Promise<void> {
    const store = getStore();
    if (!store) return;

    try {
      await store.set(key, entry);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        await evictExpiredPersistentEntries(store);
        try {
          await store.set(key, entry);
        } catch {
          // Keep in-memory cache working even when persistent storage stays full.
        }
      }
      // Ignore persistence failures and keep in-memory cache working.
    }
  }

  async function readCacheEntry<T>(
    key: string,
    readOptions?: CacheReadOptions<T>
  ): Promise<CacheEntry<T> | null> {
    const memoryEntry = getMemoryEntry<T>(key, readOptions);
    if (memoryEntry) {
      return memoryEntry;
    }

    const persistentEntry = await readPersistentEntry<T>(key, readOptions);
    if (persistentEntry) {
      // Preserve the original expiresAt timestamp so reading never extends TTL.
      setMemoryEntry(key, persistentEntry);
      return persistentEntry;
    }

    return null;
  }

  async function writeCacheEntry<T>(
    key: string,
    data: T,
    ttlMs: number
  ): Promise<CacheEntry<T>> {
    const entry: CacheEntry<T> = {
      data,
      expiresAt: getNow() + ttlMs,
    };
    setMemoryEntry(key, entry);
    await writePersistentEntry(key, entry);
    return entry;
  }

  async function deleteCacheEntry(key: string): Promise<void> {
    memoryCache.delete(key);
    inFlight.delete(key);
    const store = getStore();
    if (store) {
      await store.del(key).catch(() => undefined);
    }
  }

  async function getOrSetCache<T>(
    key: string,
    ttlMs: number,
    producer: () => Promise<T>,
    readOptions?: CacheReadOptions<T>
  ): Promise<T> {
    const memoryEntry = getMemoryEntry<T>(key, readOptions);
    if (memoryEntry) {
      return memoryEntry.data;
    }

    const pending = inFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      return pending;
    }

    const loadPromise = (async () => {
      const persistentEntry = await readPersistentEntry<T>(key, readOptions);
      if (persistentEntry) {
        // Preserve the original expiresAt timestamp so reading never extends TTL.
        setMemoryEntry(key, persistentEntry);
        return persistentEntry.data;
      }

      const freshData = await producer();
      if (readOptions?.validate && !readOptions.validate(freshData)) {
        return freshData;
      }

      await writeCacheEntry(key, freshData, ttlMs);
      return freshData;
    })();

    inFlight.set(key, loadPromise);
    try {
      return await loadPromise;
    } finally {
      if (inFlight.get(key) === loadPromise) {
        inFlight.delete(key);
      }
    }
  }

  async function invalidateCachePrefix(prefix: string): Promise<void> {
    for (const key of [...memoryCache.keys()]) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
      }
    }
    for (const key of [...inFlight.keys()]) {
      if (key.startsWith(prefix)) {
        inFlight.delete(key);
      }
    }

    const store = getStore();
    if (!store) return;

    try {
      const allKeys = await store.keys();
      await Promise.allSettled(
        allKeys
          .filter((k): k is string => typeof k === "string" && k.startsWith(prefix))
          .map((k) => store.del(k))
      );
    } catch {
      // Ignore persistent invalidation errors.
    }
  }

  function clearMemoryCache(): void {
    memoryCache.clear();
    inFlight.clear();
  }

  function getMemoryCacheSize(): number {
    return memoryCache.size;
  }

  return {
    getOrSetCache,
    readCacheEntry,
    writeCacheEntry,
    deleteCacheEntry,
    invalidateCachePrefix,
    clearMemoryCache,
    getMemoryCacheSize,
  };
}

const defaultCache = createCache();

export const getOrSetCache = defaultCache.getOrSetCache;
export const readCacheEntry = defaultCache.readCacheEntry;
export const writeCacheEntry = defaultCache.writeCacheEntry;
export const deleteCacheEntry = defaultCache.deleteCacheEntry;
export const invalidateCachePrefix = defaultCache.invalidateCachePrefix;
export const clearMemoryCache = defaultCache.clearMemoryCache;
