// Tracks whether the transit API can be reached, and retries on its own when it cannot.
// Readable with useSyncExternalStore; fires BACKEND_BACK_EVENT when the API comes back.
import { BACKEND_BASE_URL } from "./config.ts";

export type ConnectionStatus = "online" | "offline" | "server-down";

export interface ConnectionState {
  status: ConnectionStatus;
  /** When the next automatic attempt happens (ms since epoch), while disconnected. */
  nextRetryAt: number | null;
}

export const BACKEND_BACK_EVENT = "antiwalk-backend-back";
const CHANGE_EVENT = "antiwalk-connection";
/** Waits between attempts: quick at first, then backing off. */
const RETRY_DELAYS_MS = [5000, 10000, 20000, 30000];
const PROBE_TIMEOUT_MS = 4000;

const ONLINE: ConnectionState = { status: "online", nextRetryAt: null };
let state: ConnectionState = ONLINE;
let attempt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let activeProbeId = 0;
let activeController: AbortController | null = null;
let listening = false;
let cleanupListeners: (() => void) | null = null;

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isPageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function clearRetryTimer(): void {
  if (timer !== null) {
    globalThis.clearTimeout(timer);
    timer = null;
  }
}

function computeRetryDelay(currentAttempt: number): number {
  const base = RETRY_DELAYS_MS[Math.min(currentAttempt, RETRY_DELAYS_MS.length - 1)];
  const jitter = Math.round(Math.random() * base * 0.25);
  return base + jitter;
}

function setState(next: ConnectionState): void {
  const wasDown = state.status !== "online";
  state = next;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CHANGE_EVENT));
  if (wasDown && next.status === "online") {
    window.dispatchEvent(new Event(BACKEND_BACK_EVENT));
  }
}

function suspendProbing(): void {
  clearRetryTimer();
  activeProbeId += 1;
  activeController?.abort();
  activeController = null;
  inFlight = false;
  setState({
    status: isBrowserOffline() ? "offline" : "server-down",
    nextRetryAt: null,
  });
}

async function probe(): Promise<void> {
  if (inFlight || state.status === "online") return;
  if (isBrowserOffline() || isPageHidden()) {
    suspendProbing();
    return;
  }

  clearRetryTimer();
  inFlight = true;
  const myProbeId = ++activeProbeId;
  const controller = new AbortController();
  activeController = controller;
  const timeout = globalThis.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const response = await fetch(`${BACKEND_BASE_URL}/health`, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (myProbeId !== activeProbeId || readConnection().status === "online") {
      return;
    }
    if (response.ok) {
      reportReachable();
      return;
    }
  } catch {
    // Still unreachable; schedule the next attempt below.
  } finally {
    globalThis.clearTimeout(timeout);
    if (myProbeId === activeProbeId) {
      inFlight = false;
      activeController = null;
    }
  }

  if (myProbeId !== activeProbeId || readConnection().status === "online") {
    return;
  }

  scheduleRetry();
}

function scheduleRetry(): void {
  if (isBrowserOffline() || isPageHidden()) {
    suspendProbing();
    return;
  }

  clearRetryTimer();
  const delay = computeRetryDelay(attempt);
  attempt += 1;
  timer = globalThis.setTimeout(() => {
    timer = null;
    void probe();
  }, delay);
  setState({
    status: "server-down",
    nextRetryAt: Date.now() + delay,
  });
}

function listen(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;

  const onOffline = () => {
    clearRetryTimer();
    activeProbeId += 1;
    activeController?.abort();
    activeController = null;
    inFlight = false;
    setState({ status: "offline", nextRetryAt: null });
  };

  const onOnline = () => {
    if (state.status === "online") return;
    if (isPageHidden()) {
      setState({ status: "server-down", nextRetryAt: null });
    } else {
      retryNow();
    }
  };

  const onVisibilityChange = () => {
    if (typeof document === "undefined") return;
    if (document.visibilityState === "hidden") {
      if (state.status !== "online") {
        suspendProbing();
      }
    } else if (state.status !== "online" && !isBrowserOffline()) {
      retryNow();
    }
  };

  window.addEventListener("offline", onOffline);
  window.addEventListener("online", onOnline);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  // Opened without a connection: no event will say so.
  if (isBrowserOffline()) onOffline();

  cleanupListeners = () => {
    window.removeEventListener("offline", onOffline);
    window.removeEventListener("online", onOnline);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}

/** A healthy response from the API means it is reachable. */
export function reportReachable(): void {
  attempt = 0;
  clearRetryTimer();
  activeProbeId += 1;
  activeController?.abort();
  activeController = null;
  inFlight = false;
  if (state.status !== "online") setState(ONLINE);
}

/** A request could not reach the API at all. */
export function reportUnreachable(): void {
  listen();
  if (state.status === "online") scheduleRetry();
}

/**
 * A request got no answer in time: either that endpoint is slow or the connection died without any event, which
 * only the monitor can see coming back. /health tells them apart.
 */
export async function reportTimeout(): Promise<void> {
  if (state.status !== "online" || activeController) return;
  const myProbeId = ++activeProbeId;
  const controller = new AbortController();
  activeController = controller;
  const timeout = globalThis.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  let answered = true;
  try {
    await fetch(`${BACKEND_BASE_URL}/health`, { signal: controller.signal, cache: "no-store" });
  } catch {
    answered = false;
  }
  globalThis.clearTimeout(timeout);
  // Meanwhile another request got through, or the browser said that it is offline.
  if (myProbeId !== activeProbeId) return;
  activeController = null;
  if (!answered) reportUnreachable();
}

export function retryNow(): void {
  if (state.status === "online") return;
  if (isBrowserOffline() || isPageHidden()) {
    suspendProbing();
    return;
  }
  clearRetryTimer();
  void probe();
}

export function readConnection(): ConnectionState {
  return state;
}

export const readConnectionOnServer = (): ConnectionState => ONLINE;

export function subscribeConnection(notify: () => void): () => void {
  listen();
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHANGE_EVENT, notify);
  return () => window.removeEventListener(CHANGE_EVENT, notify);
}

/** Resets module state for deterministic unit tests. */
export function resetConnectionForTests(): void {
  clearRetryTimer();
  activeProbeId += 1;
  activeController?.abort();
  activeController = null;
  inFlight = false;
  attempt = 0;
  state = ONLINE;
  cleanupListeners?.();
  cleanupListeners = null;
  listening = false;
}
