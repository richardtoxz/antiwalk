import test from "node:test";
import assert from "node:assert/strict";
import {
  TransportSocketClient,
  type WebSocketLike,
} from "../lib/transport/websocket.ts";
import {
  readConnection,
  resetConnectionForTests,
} from "../lib/transport/connection.ts";
import type { SocketConnectionState } from "../lib/transport/types.ts";

class FakeWebSocket implements WebSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: FakeWebSocket[] = [];
  static throwOnConstruct = false;

  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  closed = false;
  throwOnSend = false;
  readonly url: string;
  private listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(url: string) {
    if (FakeWebSocket.throwOnConstruct) {
      throw new Error("WebSocket construction failed");
    }
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  send(data: string): void {
    if (this.throwOnSend) {
      throw new Error("Socket write failed");
    }
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  emitOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.emit("open", {});
  }

  emitMessage(data: unknown): void {
    this.emit("message", { data });
  }

  emitError(): void {
    this.emit("error", {});
  }

  emitClose(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close", {});
  }

  private emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }
}

test.afterEach(() => {
  FakeWebSocket.instances = [];
  FakeWebSocket.throwOnConstruct = false;
  resetConnectionForTests();
});

test("zombie socket events are completely ignored after replacement or disconnect", () => {
  const client = new TransportSocketClient({
    url: "ws://example.test",
    WebSocketImpl: FakeWebSocket,
  });

  const states: SocketConnectionState[] = [];
  const received: unknown[] = [];
  client.onConnectionStateChange((s) => states.push(s));

  const listener = (payload: unknown) => received.push(payload);
  client.subscribe("metro:trains", listener);
  assert.equal(FakeWebSocket.instances.length, 1);
  const socket1 = FakeWebSocket.instances[0];

  client.disconnect();
  client.subscribe("metro:trains", listener);
  assert.equal(FakeWebSocket.instances.length, 2);
  const socket2 = FakeWebSocket.instances[1];
  socket2.emitOpen();

  const statesBeforeZombie = [...states];
  // Fire every event on the stale zombie socket1.
  socket1.emitOpen();
  socket1.emitMessage(JSON.stringify({ topic: "metro:trains", data: ["zombie"] }));
  socket1.emitError();
  socket1.emitClose();

  assert.deepEqual(states, statesBeforeZombie);
  assert.deepEqual(received, []);
  assert.equal(readConnection().status, "online");

  // Active socket2 still receives messages normally.
  socket2.emitMessage(JSON.stringify({ topic: "metro:trains", data: ["live"] }));
  assert.equal(received.length, 1);

  client.disconnect();
});

test("subscribing two listeners to the same topic sends subscribe only once", () => {
  const client = new TransportSocketClient({
    url: "ws://example.test",
    WebSocketImpl: FakeWebSocket,
  });

  const aCalls: unknown[] = [];
  const bCalls: unknown[] = [];

  // Both subscribe while CONNECTING:
  client.subscribe("metro:trains", (p) => aCalls.push(p));
  client.subscribe("metro:trains", (p) => bCalls.push(p));

  assert.equal(FakeWebSocket.instances.length, 1);
  const socket = FakeWebSocket.instances[0];
  assert.deepEqual(socket.sent, []);

  socket.emitOpen();
  assert.deepEqual(socket.sent, [
    JSON.stringify({ action: "subscribe", topic: "metro:trains" }),
  ]);

  // A third listener subscribes while already OPEN: still no duplicate subscribe!
  const cCalls: unknown[] = [];
  client.subscribe("metro:trains", (p) => cCalls.push(p));
  assert.equal(socket.sent.length, 1);

  // Subscribing to a new topic while OPEN sends subscribe once for that new topic.
  client.subscribe("metro:schedule", () => {});
  assert.equal(socket.sent.length, 2);
  assert.equal(
    socket.sent[1],
    JSON.stringify({ action: "subscribe", topic: "metro:schedule" })
  );

  socket.emitMessage(JSON.stringify({ topic: "metro:trains", data: [1] }));
  assert.equal(aCalls.length, 1);
  assert.equal(bCalls.length, 1);
  assert.equal(cCalls.length, 1);

  client.disconnect();
});

test("unsubscribing the last listener closes socket and cancels reconnection", () => {
  const client = new TransportSocketClient({
    url: "ws://example.test",
    WebSocketImpl: FakeWebSocket,
  });

  const listener1 = () => {};
  const listener2 = () => {};
  client.subscribe("metro:trains", listener1);
  client.subscribe("metro:trains", listener2);

  const socket = FakeWebSocket.instances[0];
  socket.emitOpen();

  client.unsubscribe("metro:trains", listener1);
  assert.equal(socket.closed, false);
  assert.equal(socket.sent.length, 1); // only initial subscribe

  client.unsubscribe("metro:trains", listener2);
  assert.equal(socket.closed, true);
  assert.equal(
    socket.sent[1],
    JSON.stringify({ action: "unsubscribe", topic: "metro:trains" })
  );

  // Even if close fires afterwards, no new WebSocket is created.
  socket.emitClose();
  assert.equal(FakeWebSocket.instances.length, 1);
});

test("socket.send exceptions are caught safely without breaking callers", () => {
  const client = new TransportSocketClient({
    url: "ws://example.test",
    WebSocketImpl: FakeWebSocket,
  });

  const listener = () => {};
  client.subscribe("metro:trains", listener);
  const socket = FakeWebSocket.instances[0];
  socket.throwOnSend = true;

  assert.doesNotThrow(() => socket.emitOpen());
  assert.doesNotThrow(() => client.subscribe("metro:schedule", () => {}));
  assert.doesNotThrow(() => client.unsubscribe("metro:trains", listener));
  assert.doesNotThrow(() => client.disconnect());
});

test("WebSocket constructor exceptions are caught safely", () => {
  FakeWebSocket.throwOnConstruct = true;
  const client = new TransportSocketClient({
    url: "ws://example.test",
    WebSocketImpl: FakeWebSocket,
  });

  const states: SocketConnectionState[] = [];
  client.onConnectionStateChange((s) => states.push(s));

  assert.doesNotThrow(() => client.subscribe("metro:trains", () => {}));
  assert.ok(states.includes("error"));
  // Networks that block only WebSocket must not look like an outage of the whole API.
  assert.equal(readConnection().status, "online");

  client.disconnect();
});

test("reconnections pause while document is hidden and resume when visible again", () => {
  const docTarget = new EventTarget();
  let visibilityState: "visible" | "hidden" = "hidden";
  Object.defineProperty(docTarget, "visibilityState", {
    configurable: true,
    get: () => visibilityState,
  });

  const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: docTarget,
  });

  let timersScheduled = 0;
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    timersScheduled += 1;
    return origSetTimeout(...args);
  }) as typeof setTimeout;

  try {
    const client = new TransportSocketClient({
      url: "ws://example.test",
      WebSocketImpl: FakeWebSocket,
    });

    client.subscribe("metro:trains", () => {});
    assert.equal(FakeWebSocket.instances.length, 1);

    // Socket closes while hidden -> must NOT schedule a background reconnect timer.
    timersScheduled = 0;
    FakeWebSocket.instances[0].emitClose();
    assert.equal(timersScheduled, 0);
    assert.equal(FakeWebSocket.instances.length, 1);

    // Tab becomes visible again -> resumes connection immediately while listeners > 0.
    visibilityState = "visible";
    docTarget.dispatchEvent(new Event("visibilitychange"));
    assert.equal(FakeWebSocket.instances.length, 2);

    client.disconnect();
  } finally {
    globalThis.setTimeout = origSetTimeout;
    if (prevDocDesc) {
      Object.defineProperty(globalThis, "document", prevDocDesc);
    } else {
      delete (globalThis as Record<string, unknown>).document;
    }
  }
});

test("a socket that goes silent is replaced, and one that keeps talking is kept", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new TransportSocketClient({ url: "ws://example.test", WebSocketImpl: FakeWebSocket, random: () => 0 });
  client.subscribe("metro:trains", () => {});
  const [first] = FakeWebSocket.instances;
  first.emitOpen();
  for (let i = 0; i < 10; i += 1) {
    t.mock.timers.tick(15_000);
    first.emitMessage(JSON.stringify({ topic: "metro:trains", data: [] }));
  }
  assert.equal(FakeWebSocket.instances.length, 1);

  // The phone loses the signal: no close event ever comes.
  t.mock.timers.tick(90_000);
  assert.equal(first.closed, true);
  t.mock.timers.tick(1_000);
  assert.equal(FakeWebSocket.instances.length, 2);
  FakeWebSocket.instances[1].emitOpen();
  assert.deepEqual(FakeWebSocket.instances[1].sent, [JSON.stringify({ action: "subscribe", topic: "metro:trains" })]);

  client.disconnect();
  t.mock.timers.tick(600_000);
  assert.equal(FakeWebSocket.instances.length, 2);
});

test("a server that closes or refuses the socket is not asked more than about once a minute", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const opens of [true, false]) {
    FakeWebSocket.instances = [];
    const client = new TransportSocketClient({ url: "ws://example.test", WebSocketImpl: FakeWebSocket, random: () => 0 });
    client.subscribe("metro:trains", () => {});
    for (let second = 0; second < 600; second += 1) {
      const socket = FakeWebSocket.instances.at(-1)!;
      if (socket.readyState === FakeWebSocket.CONNECTING) {
        if (opens) socket.emitOpen();
        socket.emitClose();
      }
      t.mock.timers.tick(1000);
    }
    client.disconnect();
    const attempts = FakeWebSocket.instances.length;
    assert.ok(attempts <= 17, `${attempts} attempts in ten minutes, opens: ${opens}`);
  }
});
