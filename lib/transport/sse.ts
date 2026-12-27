import { fetchEventSource } from "@microsoft/fetch-event-source";
import { BACKEND_BASE_URL } from "./config.ts";
import { reportReachable, reportUnreachable } from "./connection.ts";

export type SseMessageListener = (payload: unknown) => void;
export type FallbackChangeListener = (isFallback: boolean) => void;

export interface SseClientOptions {
  baseUrl?: string;
  eventSourceFn?: typeof fetchEventSource;
  random?: () => number;
}

class SseHttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SseHttpError";
    this.status = status;
  }
}

function isPermanentClientStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function normalizeRouteIds(routeIds: number[]): number[] {
  const unique = new Set<number>();
  for (const id of routeIds) {
    if (Number.isSafeInteger(id) && id > 0) {
      unique.add(id);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export class SseTransportClient {
  private activeRouteIds: number[] = [];
  private abortController: AbortController | null = null;
  private isFallbackState = false;
  private failureCount = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private messageListeners = new Set<SseMessageListener>();
  private fallbackListeners = new Set<FallbackChangeListener>();
  private readonly baseUrl: string;
  private readonly customEventSourceFn?: typeof fetchEventSource;
  private readonly random: () => number;

  constructor(options: SseClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? BACKEND_BASE_URL;
    this.customEventSourceFn = options.eventSourceFn;
    this.random = options.random ?? Math.random;
  }

  subscribe(listener: SseMessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onFallbackChange(listener: FallbackChangeListener): () => void {
    this.fallbackListeners.add(listener);
    listener(this.isFallbackState);
    return () => {
      this.fallbackListeners.delete(listener);
    };
  }

  get isFallback(): boolean {
    return this.isFallbackState;
  }

  private setFallback(value: boolean): void {
    if (this.isFallbackState !== value) {
      this.isFallbackState = value;
      for (const listener of [...this.fallbackListeners]) {
        try {
          listener(value);
        } catch {
          // Isolate listener errors.
        }
      }
    }
  }

  setMonitoredRoutes(routeIds: number[]): void {
    const normalized = normalizeRouteIds(routeIds);
    const nextKey = normalized.join(",");
    const prevKey = this.activeRouteIds.join(",");

    if (nextKey === prevKey) {
      return;
    }

    this.activeRouteIds = normalized;
    this.failureCount = 0;
    this.setFallback(false);
    this.disconnect();

    if (normalized.length > 0) {
      this.connect();
    }
  }

  private connect(): void {
    if (this.activeRouteIds.length === 0) {
      return;
    }
    if (!this.customEventSourceFn && typeof window === "undefined") {
      return;
    }

    this.disconnectOnlyConnection();

    const controller = new AbortController();
    this.abortController = controller;
    const currentSignal = controller.signal;
    const routeIdsStr = this.activeRouteIds.join(",");
    const url = `${this.baseUrl}/api/monitor/sse/${routeIdsStr}`;
    const eventSource = this.customEventSourceFn ?? fetchEventSource;

    void eventSource(url, {
      method: "GET",
      signal: currentSignal,
      openWhenHidden: false,
      onopen: async (response) => {
        if (currentSignal.aborted) return;

        if (response.status < 500) {
          reportReachable();
        }

        if (
          response.ok &&
          response.headers.get("content-type")?.includes("text/event-stream")
        ) {
          this.failureCount = 0;
          this.setFallback(false);
          return;
        }

        throw new SseHttpError(
          `SSE handshaking failed with status ${response.status}`,
          response.status
        );
      },
      onmessage: (msg) => {
        if (currentSignal.aborted) return;

        if (this.failureCount > 0) {
          this.failureCount = 0;
        }
        this.setFallback(false);

        if (!msg.data) return;

        let payload: unknown;
        try {
          payload = JSON.parse(msg.data);
        } catch {
          return;
        }

        for (const listener of [...this.messageListeners]) {
          try {
            listener(payload);
          } catch {
            // Isolate listener errors so other subscribers still receive updates.
          }
        }
      },
      onclose: () => {
        if (currentSignal.aborted) return;
        this.handleConnectionFailure();
      },
      onerror: (err) => {
        if (currentSignal.aborted) {
          throw err;
        }
        if (err instanceof TypeError) {
          reportUnreachable();
        }
        if (err instanceof SseHttpError && isPermanentClientStatus(err.status)) {
          this.disconnect();
          throw err;
        }
        this.handleConnectionFailure();
        throw err;
      },
    }).catch(() => {
      // Handled via onerror / reconnect scheduling.
    });
  }

  private handleConnectionFailure(): void {
    if (this.activeRouteIds.length === 0) {
      return;
    }

    this.failureCount += 1;

    if (this.failureCount >= 3) {
      this.setFallback(true);
    }

    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const baseDelay = 1000;
    const maxDelay = 16000;
    const expDelay = Math.min(maxDelay, baseDelay * 2 ** this.failureCount);
    const jitter = this.random() * 1000;
    const reconnectDelay = expDelay + jitter;

    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.activeRouteIds.length > 0) {
        this.connect();
      }
    }, reconnectDelay);
  }

  private disconnectOnlyConnection(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  disconnect(): void {
    this.disconnectOnlyConnection();
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export const sseTransportClient = new SseTransportClient();
