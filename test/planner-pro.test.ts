import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_RECENT_JOURNEYS,
  clearRecentJourneys,
  isValidRecentPlace,
  readRecentJourneys,
  readRecentJourneysOnServer,
  recordRecentJourney,
  removeRecentJourney,
  resetRecentJourneysCacheForTests,
  subscribeRecentJourneys,
} from "../lib/navigation/recent-journeys.ts";
import {
  formatJourneyShareText,
  shareJourneySummary,
} from "../lib/navigation/journey-share.ts";
import {
  evaluateAlightStage,
  shouldTriggerAlightAlert,
  type AlightStage,
  type TriggeredAlightStage,
} from "../lib/transport/alight-alert.ts";
import { evaluateMetroClosing } from "../lib/transport/metro-closing.ts";
import {
  getJourneys,
  type JourneyOption,
  type Place,
} from "../lib/transport/journeys.ts";
import type { Ride, RideStop } from "../lib/transport/rides.ts";
import { resetConnectionForTests } from "../lib/transport/connection.ts";

function installMockBrowserStorage({ throwOnSet = false } = {}) {
  const backing = new Map<string, string>();
  const listeners = new Map<string, Set<(event: Event) => void>>();

  const mockStorage: Storage = {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key: string) {
      return backing.has(key) ? backing.get(key)! : null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(key: string) {
      if (throwOnSet) throw new Error("storage blocked");
      backing.delete(key);
    },
    setItem(key: string, value: string) {
      if (throwOnSet) throw new Error("QuotaExceededError");
      backing.set(key, value);
    },
  };

  const mockWindow = {
    addEventListener(type: string, fn: (event: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: Event) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event: Event) {
      for (const fn of [...(listeners.get(event.type) ?? [])]) {
        fn(event);
      }
      return true;
    },
  };

  const prevStorage = globalThis.localStorage;
  const prevWindow = globalThis.window;

  Object.defineProperty(globalThis, "localStorage", {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  return {
    backing,
    restore() {
      Object.defineProperty(globalThis, "localStorage", {
        value: prevStorage,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    },
  };
}

function makePlace(name: string, lat: number, lng: number, extra: Partial<Place> = {}): Place {
  return { name, lat, lng, ...extra };
}

function makeRide(overrides: Partial<Ride> = {}): Ride {
  return {
    status: "active",
    endedReason: null,
    endedAt: null,
    line: "0.110",
    routeName: "UnB / Rodoviária",
    color: "#F5A300",
    textColor: "#141414",
    vehicleId: "42001",
    headsign: "Rodoviária do Plano Piloto",
    position: {
      lat: -15.8,
      lng: -47.88,
      observedAt: "2026-12-27T15:00:00.000Z",
      source: "mobilibus",
    },
    alightStop: {
      stopId: 30,
      name: "Rodoviária do Plano Piloto",
      lat: -15.7939,
      lng: -47.8828,
    },
    arrivalAt: "2026-12-27T15:10:00.000Z",
    remainingMeters: 1500,
    offRoute: false,
    createdAt: "2026-12-27T14:40:00.000Z",
    expiresAt: "2026-12-27T17:40:00.000Z",
    updatedAt: "2026-12-27T15:00:00.000Z",
    ...overrides,
  };
}

test("recent-journeys validates places, deduplicates by proximity or name, caps at 6, and falls back to memory", () => {
  assert.deepEqual(readRecentJourneysOnServer(), []);
  assert.equal(isValidRecentPlace(makePlace("Rodoviária", -15.7939, -47.8828)), true);
  assert.equal(isValidRecentPlace(makePlace("   ", -15.7939, -47.8828)), false);
  assert.equal(isValidRecentPlace(makePlace("Zero", 0, 0)), false);
  assert.equal(isValidRecentPlace(makePlace("Inválido", Number.NaN, -47.88)), false);
  assert.equal(isValidRecentPlace(makePlace("Fora", -95, -47.88)), false);

  const env = installMockBrowserStorage();
  resetRecentJourneysCacheForTests();
  try {
    const invalid = recordRecentJourney(
      makePlace("", -15.79, -47.88),
      makePlace("UnB", -15.763, -47.87),
    );
    assert.deepEqual(invalid, { recorded: false, persisted: false, entry: null });
    assert.equal(readRecentJourneys().length, 0);

    const originA = makePlace("Estação Central", -15.7939, -47.8828, { kind: "metro" });
    const destA = makePlace("UnB Campus Darcy Ribeiro", -15.7631, -47.8705, { kind: "poi" });

    const first = recordRecentJourney(originA, destA, 1000);
    assert.equal(first.recorded, true);
    assert.equal(first.persisted, true);
    assert.equal(readRecentJourneys().length, 1);

    // Reverse direction is a distinct journey pair.
    const reverse = recordRecentJourney(destA, originA, 2000);
    assert.equal(reverse.recorded, true);
    assert.equal(readRecentJourneys().length, 2);

    // Proximity deduplication (< 50 m shift on both endpoints -> replaces existing pair and moves to top).
    const nearOrigin = makePlace("Parada Próxima Central", -15.7940, -47.8829);
    const nearDest = makePlace("UnB ICC Norte", -15.7632, -47.8706);
    recordRecentJourney(nearOrigin, nearDest, 3000);
    const afterProximityDedup = readRecentJourneys();
    assert.equal(afterProximityDedup.length, 2);
    assert.equal(afterProximityDedup[0].usedAt, 3000);
    assert.equal(afterProximityDedup[0].origin.name, "Parada Próxima Central");

    // Name deduplication (case/diacritic insensitive) replaces existing pair.
    recordRecentJourney(
      makePlace("unb campus darcy ribeiro", -15.75, -47.85),
      makePlace("estacao central", -15.81, -47.91),
      4000,
    );
    assert.equal(readRecentJourneys().length, 2);
    assert.equal(readRecentJourneys()[0].usedAt, 4000);

    // "Minha localização" is located again when used, so one entry stands for it from anywhere.
    recordRecentJourney(makePlace("Minha localização", -15.75, -47.88), destA, 5000);
    recordRecentJourney(makePlace("Minha localização", -15.84, -48.05), destA, 6000);
    assert.equal(readRecentJourneys().length, 3);

    // Enforce maximum cap of 6 pairs.
    for (let i = 0; i < 6; i += 1) {
      recordRecentJourney(
        makePlace(`Origem ${i}`, -15.7 - i * 0.02, -47.8 - i * 0.02),
        makePlace(`Destino ${i}`, -15.85 - i * 0.02, -47.95 - i * 0.02),
        10_000 + i,
      );
    }
    const capped = readRecentJourneys();
    assert.equal(capped.length, MAX_RECENT_JOURNEYS);
    assert.equal(capped[0].origin.name, "Origem 5");
    assert.equal(capped[MAX_RECENT_JOURNEYS - 1].origin.name, "Origem 0");

    // Remove one and clear all.
    const removedId = capped[0].id;
    assert.equal(removeRecentJourney(removedId), true);
    assert.equal(readRecentJourneys().length, MAX_RECENT_JOURNEYS - 1);
    assert.equal(readRecentJourneys().some((r) => r.id === removedId), false);

    assert.equal(clearRecentJourneys(), true);
    assert.equal(readRecentJourneys().length, 0);
  } finally {
    env.restore();
    resetRecentJourneysCacheForTests();
  }

  // Memory fallback when localStorage throws.
  const blocked = installMockBrowserStorage({ throwOnSet: true });
  resetRecentJourneysCacheForTests();
  try {
    let notifications = 0;
    const unsub = subscribeRecentJourneys(() => {
      notifications += 1;
    });
    const res = recordRecentJourney(
      makePlace("Águas Claras", -15.839, -48.028),
      makePlace("Esplanada", -15.798, -47.868),
      20_000,
    );
    assert.equal(res.recorded, true);
    assert.equal(res.persisted, false);
    assert.equal(notifications, 1);
    assert.equal(readRecentJourneys().length, 1);
    assert.equal(readRecentJourneys()[0].origin.name, "Águas Claras");
    unsub();
  } finally {
    blocked.restore();
    resetRecentJourneysCacheForTests();
  }
});

test("journey-share formats multimodal walk + bus + metro itineraries with fare and falls back cleanly", async () => {
  const multimodalOption: JourneyOption = {
    id: "opt-1",
    durationMinutes: 48,
    arrivalAt: "2026-12-27T17:48:00.000Z", // 14:48 BRT
    transfers: 1,
    walkMeters: 350,
    baseFare: 5.5,
    tightConnection: false,
    legs: [
      {
        mode: "walk",
        from: makePlace("SQN 208", -15.76, -47.88),
        to: makePlace("Parada L2 Norte", -15.762, -47.878),
        departureAt: "2026-12-27T17:00:00.000Z",
        arrivalAt: "2026-12-27T17:04:00.000Z",
        source: "estimated",
        distanceMeters: 350,
        path: [],
      },
      {
        mode: "bus",
        line: "0.110",
        headsign: "Rodoviária",
        from: makePlace("Parada L2 Norte", -15.762, -47.878),
        to: makePlace("Rodoviária do Plano Piloto", -15.7939, -47.8828),
        departureAt: "2026-12-27T17:05:00.000Z", // 14:05 BRT
        arrivalAt: "2026-12-27T17:20:00.000Z", // 14:20 BRT
        source: "realtime",
        path: [],
      },
      {
        mode: "metro",
        line: "Linha Verde",
        headsign: "Samambaia",
        from: makePlace("Estação Central", -15.7939, -47.8828),
        to: makePlace("Estação Águas Claras", -15.8401, -48.0282),
        departureAt: "2026-12-27T17:24:00.000Z", // 14:24 BRT
        arrivalAt: "2026-12-27T17:48:00.000Z", // 14:48 BRT
        source: "scheduled",
        path: [],
      },
    ],
  };

  const text = formatJourneyShareText(
    multimodalOption,
    "SQN 208",
    "Estação Águas Claras",
  );

  assert.match(text, /Rota no Antiwalk: SQN 208 → Estação Águas Claras/);
  assert.match(text, /48 min/);
  assert.match(text, /14:48/);
  assert.match(text, /1 troca/);
  assert.match(text, /R\$ 5,50/);
  assert.match(text, /1\. Caminhar 350 m: SQN 208 → Parada L2 Norte/);
  assert.match(text, /2\. Ônibus linha 0\.110 \(sentido Rodoviária\): Parada L2 Norte → Rodoviária do Plano Piloto \(14:05–14:20\)/);
  assert.match(text, /3\. Metrô Linha Verde \(sentido Samambaia\): Estação Central → Estação Águas Claras \(14:24–14:48\)/);

  // Test shareJourneySummary with mocked navigator.share and clipboard fallback.
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    let copiedText = "";
    Object.defineProperty(globalThis, "navigator", {
      value: {
        share: async () => {
          throw new DOMException("User cancelled", "AbortError");
        },
        clipboard: {
          writeText: async (value: string) => {
            copiedText = value;
          },
        },
      },
      configurable: true,
    });
    assert.equal(await shareJourneySummary(text), "cancelled");
    assert.equal(copiedText, "");

    Object.defineProperty(globalThis, "navigator", {
      value: {
        share: async () => {
          throw new Error("NotAllowedError");
        },
        clipboard: {
          writeText: async (value: string) => {
            copiedText = value;
          },
        },
      },
      configurable: true,
    });
    assert.equal(await shareJourneySummary(text), "copied");
    assert.equal(copiedText, text);

    Object.defineProperty(globalThis, "navigator", {
      value: {
        share: async () => {},
      },
      configurable: true,
    });
    assert.equal(await shareJourneySummary(text), "shared");

    Object.defineProperty(globalThis, "navigator", {
      value: {},
      configurable: true,
    });
    assert.equal(await shareJourneySummary(text), "failed");
  } finally {
    if (prevNavigator) {
      Object.defineProperty(globalThis, "navigator", prevNavigator);
    }
  }
});

test("alight-alert evaluates stages accurately by distance and stops and guards monotonic progression without spam", () => {
  // Idle states
  assert.deepEqual(evaluateAlightStage(null, 100), {
    stage: "idle",
    stopsRemaining: null,
    message: null,
  });
  assert.deepEqual(
    evaluateAlightStage(makeRide({ status: "ended" }), 50),
    { stage: "idle", stopsRemaining: null, message: null },
  );
  assert.deepEqual(
    evaluateAlightStage(makeRide({ alightStop: null }), 50),
    { stage: "idle", stopsRemaining: null, message: null },
  );

  // Distance-based thresholds
  const baseRide = makeRide();
  const tracking = evaluateAlightStage(baseRide, 1200);
  assert.equal(tracking.stage, "tracking");
  assert.equal(tracking.message, null);

  const approaching = evaluateAlightStage(baseRide, 550);
  assert.equal(approaching.stage, "approaching");
  assert.match(approaching.message!, /Aproximando-se/);
  assert.match(approaching.message!, /Rodoviária do Plano Piloto/);

  const next = evaluateAlightStage(baseRide, 220);
  assert.equal(next.stage, "next");
  assert.match(next.message!, /Sua parada está chegando/);

  const arrived = evaluateAlightStage(baseRide, 65);
  assert.equal(arrived.stage, "arrived");
  assert.equal(arrived.stopsRemaining, 0);
  assert.equal(arrived.message, "Você chegou em Rodoviária do Plano Piloto");

  // The position comes late: the time left counts even while the last known one is far
  assert.equal(evaluateAlightStage(makeRide({ arrivalAt: "2026-12-27T15:03:00.000Z" }), 1500).stage, "approaching");
  assert.equal(evaluateAlightStage(makeRide({ arrivalAt: "2026-12-27T15:01:30.000Z" }), 1500).stage, "next");
  assert.equal(evaluateAlightStage(makeRide({ arrivalAt: null }), 1500).stage, "tracking");

  // Route stop counting via stopsAhead with route polyline
  const routeCoordinates: [number, number][] = [
    [-15.82, -47.88],
    [-15.81, -47.88],
    [-15.8, -47.88],
    [-15.79, -47.88],
  ];
  const stops: RideStop[] = [
    { stopId: 10, name: "Parada 1", lat: -15.818, lng: -47.88 },
    { stopId: 20, name: "Parada 2", lat: -15.81, lng: -47.88 },
    { stopId: 30, name: "Parada 3", lat: -15.8, lng: -47.88 },
    { stopId: 40, name: "Parada Final", lat: -15.79, lng: -47.88 },
  ];

  // Bus at -15.815 has 3 stops ahead (20, 30, 40) -> tracking (distance > 600m)
  const threeStopsOut = evaluateAlightStage(
    makeRide({
      position: { lat: -15.815, lng: -47.88, observedAt: null, source: "gps" },
      alightStop: stops[3],
    }),
    2800,
    { stops, coordinates: routeCoordinates },
  );
  assert.equal(threeStopsOut.stage, "tracking");
  assert.equal(threeStopsOut.stopsRemaining, 3);

  // Bus at -15.808 has 2 stops ahead (30, 40) -> approaching even if > 600m
  const twoStopsOut = evaluateAlightStage(
    makeRide({
      position: { lat: -15.808, lng: -47.88, observedAt: null, source: "gps" },
      alightStop: stops[3],
    }),
    2000,
    { stops, coordinates: routeCoordinates },
  );
  assert.equal(twoStopsOut.stage, "approaching");
  assert.equal(twoStopsOut.stopsRemaining, 2);
  assert.match(twoStopsOut.message!, /2 paradas/);

  // Bus at -15.798 has 1 stop ahead (40) -> next even if > 250m
  const oneStopOut = evaluateAlightStage(
    makeRide({
      position: { lat: -15.798, lng: -47.88, observedAt: null, source: "gps" },
      alightStop: stops[3],
    }),
    900,
    { stops, coordinates: routeCoordinates },
  );
  assert.equal(oneStopOut.stage, "next");
  assert.equal(oneStopOut.stopsRemaining, 1);

  // Fallback with routeStops on ride without route polyline, and offRoute guard
  const stopsOnlyApproaching = evaluateAlightStage(
    {
      ...makeRide({
        position: { lat: -15.81, lng: -47.88, observedAt: null, source: "gps" },
        alightStop: stops[3],
      }),
      routeStops: stops,
    },
    1800,
  );
  assert.equal(stopsOnlyApproaching.stage, "approaching");
  assert.equal(stopsOnlyApproaching.stopsRemaining, 2);

  const offRouteRide = evaluateAlightStage(
    makeRide({
      position: { lat: -15.798, lng: -47.88, observedAt: null, source: "gps" },
      alightStop: stops[3],
      offRoute: true,
    }),
    1500,
    { stops, coordinates: routeCoordinates },
  );
  assert.equal(offRouteRide.stage, "tracking");
  assert.equal(offRouteRide.stopsRemaining, null);

  // Monotonic progression guard — zero spam, zero regression
  const sequence: { prev: TriggeredAlightStage; next: AlightStage; expected: boolean }[] = [
    { prev: "none", next: "idle", expected: false },
    { prev: "none", next: "tracking", expected: false },
    { prev: "none", next: "approaching", expected: true },
    { prev: "approaching", next: "approaching", expected: false },
    { prev: "approaching", next: "tracking", expected: false },
    { prev: "approaching", next: "next", expected: true },
    { prev: "next", next: "approaching", expected: false },
    { prev: "next", next: "next", expected: false },
    { prev: "next", next: "arrived", expected: true },
    { prev: "arrived", next: "arrived", expected: false },
    { prev: "arrived", next: "next", expected: false },
    { prev: "none", next: "arrived", expected: true },
  ];

  for (const step of sequence) {
    assert.equal(
      shouldTriggerAlightAlert(step.prev, step.next),
      step.expected,
      `${step.prev} -> ${step.next}`,
    );
  }
});

test("the alighting alert still speaks when the ride ends or the connection drops", () => {
  const over = (endedReason: Ride["endedReason"]) =>
    evaluateAlightStage(makeRide({ status: "ended", endedReason }), 1500);
  // The bus can go from two stops away to the end of the ride between two positions.
  assert.equal(over("arrived").stage, "arrived");
  assert.equal(over("owner").stage, "idle");
  for (const reason of ["signal-lost", "expired", "trip-finished"] as const) {
    assert.equal(over(reason).stage, "lost");
    assert.match(over(reason).message!, /o aviso parou.*Fique de olho/);
  }
  assert.equal(shouldTriggerAlightAlert("none", "lost"), true);
  assert.equal(shouldTriggerAlightAlert("approaching", "lost"), true);
  assert.equal(shouldTriggerAlightAlert("next", "lost"), false);

  // Without news from the server, the forecast goes on by the clock of the phone.
  const ride = makeRide({ updatedAt: "2026-12-27T15:00:00.000Z", arrivalAt: "2026-12-27T15:10:00.000Z" });
  const at = (time: string) => evaluateAlightStage(ride, 5000, { now: Date.parse(`2026-12-27T${time}Z`) }).stage;
  assert.equal(at("15:05:00"), "tracking");
  assert.equal(at("15:07:30"), "approaching");
  assert.equal(at("15:08:45"), "next");
  assert.equal(at("14:00:00"), "tracking", "um relógio atrasado não atrasa o aviso");

  // Whoever follows the link is not the one getting off.
  assert.equal(evaluateAlightStage(ride, 220, { follower: true }).message, "O ônibus está chegando em Rodoviária do Plano Piloto.");
  assert.equal(evaluateAlightStage(ride, 50, { follower: true }).message, "O ônibus chegou em Rodoviária do Plano Piloto");
});

test("metro-closing evaluates America/Sao_Paulo schedules including post-midnight closing windows", () => {
  const regularSchedule = {
    ds_hora_inicio: "05:30",
    ds_hora_fim: "23:30",
    st_paralisado: "n" as const,
  };

  // Brasília (America/Sao_Paulo) is UTC-3.
  // 14:00 BRT = 17:00 UTC -> open
  const daytime = evaluateMetroClosing(
    regularSchedule,
    Date.parse("2026-12-27T17:00:00.000Z"),
  );
  assert.equal(daytime.status, "open");
  assert.equal(daytime.label, null);

  // 22:29 BRT = 01:29 UTC next day -> 61 min left -> still open
  const sixtyOneMin = evaluateMetroClosing(
    regularSchedule,
    Date.parse("2026-12-28T01:29:00.000Z"),
  );
  assert.equal(sixtyOneMin.status, "open");
  assert.equal(sixtyOneMin.minutesLeft, 61);

  // 22:45 BRT = 01:45 UTC next day -> 45 min left -> closing-soon
  const fortyFiveMin = evaluateMetroClosing(
    regularSchedule,
    Date.parse("2026-12-28T01:45:00.000Z"),
  );
  assert.deepEqual(fortyFiveMin, {
    status: "closing-soon",
    minutesLeft: 45,
    closesAt: "23:30",
    label: "Últimos trens — fecha em 45 min (às 23:30)",
  });

  // 23:25 BRT = 02:25 UTC next day -> 5 min left -> closing-soon
  const fiveMin = evaluateMetroClosing(
    regularSchedule,
    Date.parse("2026-12-28T02:25:00.000Z"),
  );
  assert.deepEqual(fiveMin, {
    status: "closing-soon",
    minutesLeft: 5,
    closesAt: "23:30",
    label: "Últimos trens — fecha em 5 min (às 23:30)",
  });

  // 23:30 BRT = 02:30 UTC next day -> closed
  const atClosing = evaluateMetroClosing(
    regularSchedule,
    Date.parse("2026-12-28T02:30:00.000Z"),
  );
  assert.equal(atClosing.status, "closed");
  assert.equal(atClosing.label, null);

  // 23:45 BRT = 02:45 UTC next day -> closed
  const afterClosing = evaluateMetroClosing(
    regularSchedule,
    Date.parse("2026-12-28T02:45:00.000Z"),
  );
  assert.equal(afterClosing.status, "closed");

  // Post-midnight schedule: 05:30 -> 00:30
  const postMidnightSchedule = {
    ds_hora_inicio: "05:30",
    ds_hora_fim: "00:30",
    st_paralisado: "n" as const,
  };

  // 23:45 BRT = 02:45 UTC -> 45 min until 00:30
  const beforeMidnight = evaluateMetroClosing(
    postMidnightSchedule,
    Date.parse("2026-12-28T02:45:00.000Z"),
  );
  assert.deepEqual(beforeMidnight, {
    status: "closing-soon",
    minutesLeft: 45,
    closesAt: "00:30",
    label: "Últimos trens — fecha em 45 min (às 00:30)",
  });

  // 00:10 BRT = 03:10 UTC -> 20 min until 00:30
  const afterMidnight = evaluateMetroClosing(
    postMidnightSchedule,
    Date.parse("2026-12-28T03:10:00.000Z"),
  );
  assert.deepEqual(afterMidnight, {
    status: "closing-soon",
    minutesLeft: 20,
    closesAt: "00:30",
    label: "Últimos trens — fecha em 20 min (às 00:30)",
  });

  // 00:35 BRT = 03:35 UTC -> closed
  const postMidnightClosed = evaluateMetroClosing(
    postMidnightSchedule,
    Date.parse("2026-12-28T03:35:00.000Z"),
  );
  assert.equal(postMidnightClosed.status, "closed");

  // Paralyzed & unavailable
  assert.equal(
    evaluateMetroClosing(
      { ...regularSchedule, st_paralisado: "s" },
      Date.parse("2026-12-28T02:25:00.000Z"),
    ).status,
    "paralyzed",
  );
  assert.equal(evaluateMetroClosing(undefined, Date.now()).status, "unavailable");
});

test("getJourneys sends departureAt when valid and omits it when absent or invalid", async () => {
  const originalFetch = globalThis.fetch;
  const capturedBodies: Record<string, unknown>[] = [];

  globalThis.fetch = async (_input, init) => {
    const rawBody = typeof init?.body === "string" ? init.body : "{}";
    capturedBodies.push(JSON.parse(rawBody) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        options: [],
        coverage: { state: "ready", indexed: 100, total: 100, failed: 0, stale: false },
        notices: [],
        metroAvailable: true,
        calculatedAt: "2026-12-27T15:00:00.000Z",
        departureAt: "2026-12-27T15:30:00.000Z",
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  try {
    const origin = makePlace("Rodoviária", -15.7939, -47.8828);
    const destination = makePlace("Águas Claras", -15.8401, -48.0282);

    // 1. Valid departureAt included
    await getJourneys(
      origin,
      destination,
      800,
      undefined,
      "token-123",
      "2026-12-27T15:30:00.000Z",
    );
    assert.equal(capturedBodies[0].departureAt, "2026-12-27T15:30:00.000Z");
    assert.equal(capturedBodies[0]["cf-turnstile-response"], "token-123");
    assert.equal(capturedBodies[0].maxWalkMeters, 800);

    // 2. Omitted departureAt not present in body
    await getJourneys(origin, destination, 800);
    assert.equal("departureAt" in capturedBodies[1], false);

    // 3. Invalid departureAt omitted
    await getJourneys(origin, destination, 800, undefined, undefined, "not-a-date");
    assert.equal("departureAt" in capturedBodies[2], false);
  } finally {
    globalThis.fetch = originalFetch;
    resetConnectionForTests();
  }
});
