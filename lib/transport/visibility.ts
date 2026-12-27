"use client";

import { useCallback, useSyncExternalStore } from "react";

const visibilityListeners = new Set<() => void>();
let visibilityBound = false;

function handleVisibilityChange() {
  for (const listener of [...visibilityListeners]) {
    listener();
  }
}

function getVisibilitySnapshot(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState === "visible";
}

function getVisibilityServerSnapshot(): boolean {
  return true;
}

function subscribeVisibility(listener: () => void): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  visibilityListeners.add(listener);
  if (!visibilityBound) {
    visibilityBound = true;
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }

  return () => {
    visibilityListeners.delete(listener);
    if (visibilityListeners.size === 0 && visibilityBound) {
      visibilityBound = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
  };
}

export function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    getVisibilitySnapshot,
    getVisibilityServerSnapshot
  );
}

interface ClockStore {
  interval: number;
  now: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
  unsubVisibility: (() => void) | null;
}

const clockStores = new Map<number, ClockStore>();

function notifyClock(store: ClockStore) {
  store.now = Date.now();
  for (const listener of [...store.listeners]) {
    listener();
  }
}

function syncClockTimer(store: ClockStore) {
  if (store.timer !== null) {
    globalThis.clearInterval(store.timer);
    store.timer = null;
  }

  if (store.listeners.size > 0 && getVisibilitySnapshot()) {
    store.timer = globalThis.setInterval(() => {
      notifyClock(store);
    }, store.interval);
  }
}

function getOrCreateClockStore(interval: number): ClockStore {
  let store = clockStores.get(interval);
  if (!store) {
    store = {
      interval,
      now: Date.now(),
      listeners: new Set(),
      timer: null,
      unsubVisibility: null,
    };
    clockStores.set(interval, store);
  }
  return store;
}

function subscribeClock(interval: number, listener: () => void): () => void {
  const store = getOrCreateClockStore(interval);
  store.listeners.add(listener);

  if (store.listeners.size === 1) {
    store.unsubVisibility = subscribeVisibility(() => {
      if (getVisibilitySnapshot()) {
        notifyClock(store);
      }
      syncClockTimer(store);
    });
    syncClockTimer(store);
  }

  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0) {
      if (store.timer !== null) {
        globalThis.clearInterval(store.timer);
        store.timer = null;
      }
      store.unsubVisibility?.();
      store.unsubVisibility = null;
      clockStores.delete(interval);
    }
  };
}

const getClockServerSnapshot = () => 0;

export function useVisibleClock(interval = 15000): number {
  const normalizedInterval =
    Number.isFinite(interval) && interval > 0 ? Math.floor(interval) : 15000;

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      subscribeClock(normalizedInterval, onStoreChange),
    [normalizedInterval]
  );

  const getSnapshot = useCallback(
    () => getOrCreateClockStore(normalizedInterval).now,
    [normalizedInterval]
  );

  return useSyncExternalStore(subscribe, getSnapshot, getClockServerSnapshot);
}
