import { reportReachable } from "./connection.ts";
import { BACKEND_WS_URL } from "./config.ts";
import type { SocketConnectionState } from "./types";

type TopicListener = (payload: unknown) => void;
type ConnectionStateListener = (state: SocketConnectionState) => void;

interface WireMessage {
  action: "subscribe" | "unsubscribe";
  topic?: string;
}

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface WebSocketConstructorLike {
  readonly CONNECTING: number;
  readonly OPEN: number;
  new (url: string): WebSocketLike;
}

export interface TransportSocketClientOptions {
  url?: string;
  WebSocketImpl?: WebSocketConstructorLike;
  random?: () => number;
}

const MAX_RECONNECT_DELAY_MS = 60_000;
/** The trains come every 15 s, an empty list while the metro is closed: after this long the connection is dead. */
const SILENCE_MS = 90_000;

export class TransportSocketClient {
  private socket: WebSocketLike | null = null;
  private state: SocketConnectionState = "idle";
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;
  private closedByClient = false;
  private topicListeners = new Map<string, Set<TopicListener>>();
  private stateListeners = new Set<ConnectionStateListener>();
  private visibilityListenerBound = false;
  private readonly url: string;
  private readonly customWebSocket?: WebSocketConstructorLike;
  private readonly random: () => number;

  constructor(options: TransportSocketClientOptions = {}) {
    this.url = options.url ?? BACKEND_WS_URL;
    this.customWebSocket = options.WebSocketImpl;
    this.random = options.random ?? Math.random;
  }

  private getWebSocketCtor(): WebSocketConstructorLike | null {
    if (this.customWebSocket) {
      return this.customWebSocket;
    }
    if (typeof window === "undefined" || typeof WebSocket === "undefined") {
      return null;
    }
    return WebSocket as unknown as WebSocketConstructorLike;
  }

  private isPageHidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  private handleVisibilityChange = (): void => {
    if (typeof document === "undefined") return;

    if (document.visibilityState === "hidden") {
      this.clearReconnectTimer();
      return;
    }

    if (this.closedByClient || this.topicListeners.size === 0) {
      return;
    }

    const wsCtor = this.getWebSocketCtor();
    if (!wsCtor) return;

    const isAlive =
      this.socket !== null &&
      (this.socket.readyState === wsCtor.OPEN ||
        this.socket.readyState === wsCtor.CONNECTING);

    if (!isAlive) {
      this.connect();
    }
  };

  private bindVisibilityListener(): void {
    if (this.visibilityListenerBound || typeof document === "undefined") {
      return;
    }
    this.visibilityListenerBound = true;
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  private unbindVisibilityListener(): void {
    if (!this.visibilityListenerBound || typeof document === "undefined") {
      return;
    }
    this.visibilityListenerBound = false;
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /** A phone that loses the signal gets no close event, and the socket would look open for good. */
  private watchSilence(socket: WebSocketLike): void {
    globalThis.clearTimeout(this.silenceTimer);
    this.silenceTimer = globalThis.setTimeout(() => this.dropSocket(socket), SILENCE_MS);
  }

  private dropSocket(socket: WebSocketLike): void {
    if (this.socket !== socket) return;

    // Says nothing about the server: some networks block only WebSocket. HTTP requests report outages.
    globalThis.clearTimeout(this.silenceTimer);
    this.socket = null;
    try {
      socket.close();
    } catch {
      // Ignore close errors on already-closing sockets.
    }
    this.setState("closed");
    this.scheduleReconnect();
  }

  private setState(nextState: SocketConnectionState): void {
    this.state = nextState;
    for (const listener of [...this.stateListeners]) {
      try {
        listener(nextState);
      } catch {
        // Isolate state listener errors.
      }
    }
  }

  private sendJson(message: WireMessage): boolean {
    const wsCtor = this.getWebSocketCtor();
    const socket = this.socket;
    if (!wsCtor || !socket || socket.readyState !== wsCtor.OPEN) {
      return false;
    }

    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByClient || this.topicListeners.size === 0) {
      return;
    }

    if (!this.getWebSocketCtor()) {
      return;
    }

    this.clearReconnectTimer();

    if (this.isPageHidden()) {
      this.bindVisibilityListener();
      return;
    }

    const baseDelay = Math.min(
      MAX_RECONNECT_DELAY_MS,
      1000 * 2 ** this.reconnectAttempts
    );
    const jitter = Math.round(this.random() * Math.min(1000, baseDelay * 0.25));
    const waitMs = baseDelay + jitter;

    this.setState("reconnecting");
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closedByClient || this.topicListeners.size === 0 || this.isPageHidden()) {
        return;
      }
      this.connect();
    }, waitMs);
    this.reconnectAttempts += 1;
  }

  connect(): void {
    const wsCtor = this.getWebSocketCtor();
    if (!wsCtor) {
      return;
    }

    if (
      this.socket &&
      (this.socket.readyState === wsCtor.OPEN ||
        this.socket.readyState === wsCtor.CONNECTING)
    ) {
      return;
    }

    this.closedByClient = false;
    this.clearReconnectTimer();
    this.bindVisibilityListener();
    this.setState(this.reconnectAttempts > 0 ? "reconnecting" : "connecting");

    let socket: WebSocketLike;
    try {
      socket = new wsCtor(this.url);
    } catch {
      this.socket = null;
      this.setState("error");
      this.scheduleReconnect();
      return;
    }

    this.socket = socket;
    this.watchSilence(socket);

    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;

      this.setState("open");
      reportReachable();

      for (const topic of this.topicListeners.keys()) {
        this.sendJson({ action: "subscribe", topic });
      }
    });

    socket.addEventListener("message", (event) => {
      if (this.socket !== socket) return;

      // Only a message proves the socket: one that opens just to close would be tried every second.
      this.reconnectAttempts = 0;
      this.watchSilence(socket);

      const rawData = (event as { data?: unknown } | null)?.data;
      if (typeof rawData !== "string") return;

      let payload: { topic?: unknown };
      try {
        const parsed: unknown = JSON.parse(rawData);
        if (!parsed || typeof parsed !== "object") return;
        payload = parsed as { topic?: unknown };
      } catch {
        // Ignore malformed websocket payloads and keep the stream alive.
        return;
      }

      const dispatch = (listeners: Set<TopicListener> | undefined) => {
        if (!listeners) return;
        for (const listener of [...listeners]) {
          try {
            listener(payload);
          } catch {
            // Isolate listener errors so other subscribers still receive updates.
          }
        }
      };

      if (typeof payload.topic === "string" && payload.topic) {
        dispatch(this.topicListeners.get(payload.topic));
      }

      dispatch(this.topicListeners.get("*"));
    });

    socket.addEventListener("error", () => {
      if (this.socket !== socket) return;
      this.setState("error");
    });

    socket.addEventListener("close", () => this.dropSocket(socket));
  }

  subscribe(topic: string, listener: TopicListener): void {
    let listeners = this.topicListeners.get(topic);
    const wasEmpty = !listeners || listeners.size === 0;
    if (!listeners) {
      listeners = new Set<TopicListener>();
      this.topicListeners.set(topic, listeners);
    }

    listeners.add(listener);

    const wsCtor = this.getWebSocketCtor();
    const isOpen =
      wsCtor !== null &&
      this.socket !== null &&
      this.socket.readyState === wsCtor.OPEN;

    if (isOpen) {
      if (wasEmpty) {
        this.sendJson({ action: "subscribe", topic });
      }
      return;
    }

    this.connect();
  }

  unsubscribe(topic: string, listener?: TopicListener): void {
    const listeners = this.topicListeners.get(topic);
    if (!listeners) {
      return;
    }

    if (listener) {
      listeners.delete(listener);
    } else {
      listeners.clear();
    }

    if (listeners.size === 0) {
      this.topicListeners.delete(topic);
      this.sendJson({ action: "unsubscribe", topic });

      if (this.topicListeners.size === 0) {
        this.disconnect();
      }
    }
  }

  onConnectionStateChange(listener: ConnectionStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);

    return () => {
      this.stateListeners.delete(listener);
    };
  }

  disconnect(): void {
    this.closedByClient = true;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    globalThis.clearTimeout(this.silenceTimer);
    this.unbindVisibilityListener();

    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        // Ignore close errors on already-closing sockets.
      }
    }

    this.setState("closed");
  }
}

export const transportSocketClient = new TransportSocketClient();
