import test from "node:test";
import assert from "node:assert/strict";
import type { LngLat } from "../lib/geo/route-geometry.ts";
import {
  analyzeArrivalsHeadway,
  analyzeLineHeadway,
  canBoard,
  evaluateCatchability,
  getStopBoardArrivals,
  nearestStop,
  nextBusLabel,
  nextDeparturesLabel,
  projectVehiclesOntoStops,
  ranOut,
  stopsAwayFrom,
  walkingMinutesFromMeters,
} from "../lib/transport/stop-board.ts";
import {
  MAX_FAVORITE_STOPS,
  isFavoriteStop,
  isValidFavoriteStop,
  readFavoriteStops,
  readFavoriteStopsOnServer,
  removeFavoriteStop,
  resetFavoriteStopsCacheForTests,
  subscribeFavoriteStops,
  toggleFavoriteStop,
} from "../lib/navigation/favorite-stops.ts";

test("nextDeparturesLabel lists the soonest arrivals and drops past ones and old GPS", () => {
  const now = Date.parse("2026-12-28T11:00:00Z");
  const arrival = (line: string, seconds: number, observedAgo?: number) => ({
    line, routeId: 1, tripId: 2, headsign: "", minutes: 99,
    source: observedAgo === undefined ? ("scheduled" as const) : ("realtime" as const),
    arrivalAt: new Date(now + seconds * 1000).toISOString(),
    observedAt: observedAgo === undefined ? undefined : new Date(now - observedAgo * 1000).toISOString(),
  });
  const arrivals = [arrival("C", 720), arrival("old", -60), arrival("lost", 120, 301), arrival("A", -10, 30), arrival("B", 181), arrival("D", 900)];
  assert.equal(nextDeparturesLabel(arrivals, now), "A agora · B em 4 min · C em 12 min");
  assert.equal(nextDeparturesLabel([], now), "");
  const [bus] = arrivals;
  assert.match(nextBusLabel({ ...bus, arrivalAt: new Date(now + 60_000).toISOString() }, now), / às \d\d:\d\d$/);
  assert.equal(nextBusLabel({ ...bus, arrivalAt: new Date(now - 60_000).toISOString() }, now), "", "já passou");
});

test("ranOut tells an old answer whose buses all passed from a stop with no buses", () => {
  const now = Date.parse("2026-12-28T11:00:00Z");
  const answer = (askedAgo: number, ...inMinutes: number[]) => ({
    realtimeStatus: "available", notice: "", calculatedAt: new Date(now - askedAgo * 60_000).toISOString(),
    arrivals: inMinutes.map((minutes) => ({
      line: "0.110", routeId: 1, tripId: 2, headsign: "", source: "scheduled" as const, minutes,
      arrivalAt: new Date(now + minutes * 60_000).toISOString(),
    })),
  });
  assert.equal(ranOut(answer(9, -8, -5), now), true, "celular desbloqueado nove minutos depois");
  assert.equal(ranOut(answer(9, -8, 3), now), false, "ainda falta um ônibus");
  assert.equal(ranOut(answer(9), now), false, "a parada já não tinha ônibus");
  assert.equal(ranOut(answer(0.5, -1), now), false, "a consulta é de agora");
});

test("canBoard leaves out the buses of a line that end at the stop", () => {
  const at = (minutes: number) => new Date(Date.parse("2026-12-28T11:00:00Z") + minutes * 60_000).toISOString();
  const timetable = {
    stopId: 1, date: "2026-12-28", unconfirmed: false,
    lines: [
      { routeId: 1, line: "180.1", headsign: "São Sebastião", departures: [at(0), at(20)] },
      { routeId: 2, line: "928.1", headsign: "Circular", departures: [at(0), at(15)] },
    ],
  };
  const bus = (line: string, headsign: string, startsAt: number, arrivalAt: number) => ({
    line, headsign, routeId: 1, tripId: 2, source: "realtime" as const, minutes: 0, startsAt: at(startsAt), arrivalAt: at(arrivalAt),
  });
  assert.equal(canBoard(bus("180.1", "São Sebastião", 0, 4), timetable), true, "sai atrasado daqui");
  assert.equal(canBoard(bus("180.1", "Rodoviária", -50, 4), timetable), false, "o outro sentido acaba aqui");
  assert.equal(canBoard(bus("928.1", "Circular", 0, 90), timetable), false, "acaba a volta");
  assert.equal(canBoard(bus("928.1", "Circular", -40, 3), timetable), true, "passa no meio da volta");
  assert.equal(canBoard(bus("0.110", "UnB", 0, 90), timetable), true, "linha fora da tabela de hoje");
  assert.equal(canBoard(bus("180.1", "Rodoviária", 0, 4), undefined), true, "sem a tabela");
});

function installMockBrowserStorage({ throwOnSet = false, throwOnGet = false } = {}) {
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
      if (throwOnGet) throw new Error("storage blocked");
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

// Straight north-to-south corridor in Brasília (~0.01 deg lat ≈ 1112 m).
// Total length ~11.1 km from -15.75 to -15.85 along lng -47.88.
const CORRIDOR_LINE: LngLat[] = [
  [-47.88, -15.75],
  [-47.88, -15.85],
];

const CORRIDOR_STOPS = [
  { stopId: 101, name: "Terminal Asa Norte", lat: -15.755, lng: -47.88 }, // ~556 m
  { stopId: 102, name: "Quadra 204 Norte", lat: -15.775, lng: -47.88 },   // ~2780 m
  { stopId: 103, name: "Rodoviária", lat: -15.795, lng: -47.88 },         // ~5004 m
  { stopId: 104, name: "Asa Sul 108", lat: -15.815, lng: -47.88 },        // ~7228 m
];

test("evaluateCatchability covers all four states and invalid inputs", () => {
  assert.equal(evaluateCatchability(5, null), null);
  assert.equal(evaluateCatchability(5, undefined), null);
  assert.equal(evaluateCatchability(5, Number.NaN), null);
  assert.equal(evaluateCatchability(5, Number.POSITIVE_INFINITY), null);
  assert.equal(evaluateCatchability(5, -2), null);
  assert.equal(evaluateCatchability(Number.NaN, 4), null);

  assert.deepEqual(evaluateCatchability(3, 5), {
    status: "missed",
    label: "Não dá tempo",
  });

  assert.deepEqual(evaluateCatchability(5, 5), {
    status: "hurry",
    label: "Saia agora",
  });
  assert.deepEqual(evaluateCatchability(6, 5), {
    status: "hurry",
    label: "Saia agora",
  });

  assert.deepEqual(evaluateCatchability(9, 5), {
    status: "leave-in",
    leaveInMinutes: 4,
    label: "Saia em 4 min",
  });
  assert.deepEqual(evaluateCatchability(6.2, 5), {
    status: "leave-in",
    leaveInMinutes: 1,
    label: "Saia em 1 min",
  });
  assert.deepEqual(evaluateCatchability(20, 5), {
    status: "leave-in",
    leaveInMinutes: 15,
    label: "Saia em 15 min",
  });

  assert.deepEqual(evaluateCatchability(21, 5), {
    status: "plenty",
    label: "Dá tempo com folga",
  });

  assert.equal(walkingMinutesFromMeters(null), null);
  assert.equal(walkingMinutesFromMeters(-10), null);
  assert.equal(walkingMinutesFromMeters(0), 0);
  assert.equal(walkingMinutesFromMeters(400), 5);
});

test("projectVehiclesOntoStops and stopsAwayFrom map before-first, between, after-selected, and filter expired", () => {
  const now = Date.parse("2026-12-27T10:00:00.000Z");
  const freshAt = new Date(now - 10_000).toISOString();
  const staleAt = new Date(now - 180_000).toISOString();
  const expiredAt = new Date(now - 301_000).toISOString();

  const vehicles = [
    // Before first stop (-15.751 is ~111 m, stop 0 is ~556 m)
    { vehicleId: "V-BEFORE", lat: -15.751, lng: -47.88, observedAt: freshAt, delayMinutes: 0 },
    // Between stop 0 and stop 1 (-15.765 is ~1668 m)
    { vehicleId: "V-MID-1", lat: -15.765, lng: -47.88, observedAt: freshAt, delaySeconds: 240 },
    // Between stop 2 and stop 3 (-15.805 is ~6116 m)
    { vehicleId: "V-AFTER-SEL", lat: -15.805, lng: -47.88, observedAt: staleAt },
    // Past last stop (-15.830 is ~8896 m)
    { vehicleId: "V-PAST-END", lat: -15.83, lng: -47.88, observedAt: freshAt },
    // Expired vehicle (must be ignored)
    { vehicleId: "V-EXPIRED", lat: -15.77, lng: -47.88, observedAt: expiredAt },
    // Off-route vehicle (must be ignored)
    { vehicleId: "V-OFFROUTE", lat: -15.77, lng: -47.85, observedAt: freshAt },
  ];

  const projected = projectVehiclesOntoStops(vehicles, CORRIDOR_STOPS, CORRIDOR_LINE, now);

  assert.deepEqual(
    projected.map((v) => v.vehicleId),
    ["V-BEFORE", "V-MID-1", "V-AFTER-SEL", "V-PAST-END"],
  );

  const [beforeFirst, between01, afterSelected, pastEnd] = projected;

  assert.equal(beforeFirst.afterStopIndex, -1);
  assert.equal(beforeFirst.nextStopIndex, 0);
  assert.equal(beforeFirst.quality, "fresh");
  assert.equal(beforeFirst.delayMinutes, 0);
  assert.ok(beforeFirst.distanceToNextStopMeters > 300 && beforeFirst.distanceToNextStopMeters < 600);

  assert.equal(between01.afterStopIndex, 0);
  assert.equal(between01.nextStopIndex, 1);
  assert.equal(between01.delayMinutes, 4);

  assert.equal(afterSelected.afterStopIndex, 2);
  assert.equal(afterSelected.nextStopIndex, 3);
  assert.equal(afterSelected.quality, "stale");

  assert.equal(pastEnd.afterStopIndex, 3);
  assert.equal(pastEnd.nextStopIndex, null);
  assert.equal(pastEnd.distanceToNextStopMeters, 0);

  assert.equal(stopsAwayFrom(beforeFirst, CORRIDOR_STOPS, 103), 2);
  assert.equal(stopsAwayFrom(beforeFirst, CORRIDOR_STOPS, 101), 0);
  assert.equal(stopsAwayFrom(between01, CORRIDOR_STOPS, 102), 0);
  assert.equal(stopsAwayFrom(between01, CORRIDOR_STOPS, 103), 1);
  assert.equal(stopsAwayFrom(between01, CORRIDOR_STOPS, 104), 2);
  assert.equal(stopsAwayFrom(afterSelected, CORRIDOR_STOPS, 103), null);
  assert.equal(stopsAwayFrom(afterSelected, CORRIDOR_STOPS, 104), 0);
  assert.equal(stopsAwayFrom(pastEnd, CORRIDOR_STOPS, 104), null);
  assert.equal(stopsAwayFrom(beforeFirst, CORRIDOR_STOPS, 999), null);
  // The line comes back to the Rodoviária after the Asa Sul: a bus that left it once is still coming.
  assert.equal(stopsAwayFrom(afterSelected, [...CORRIDOR_STOPS, CORRIDOR_STOPS[2]], 103), 1);
});

test("projectVehiclesOntoStops preserves forward stop order on a circular loop route", () => {
  const now = Date.parse("2026-12-27T10:00:00.000Z");
  const freshAt = new Date(now - 5_000).toISOString();
  const loop: LngLat[] = [
    [-47.8, -15.8],
    [-47.8, -15.795],
    [-47.795, -15.795],
    [-47.795, -15.8],
    [-47.8, -15.8],
  ];
  const terminal = { stopId: 1, name: "Terminal", lat: -15.8, lng: -47.8 };
  const stops = [
    terminal,
    { stopId: 2, name: "Meio", lat: -15.795, lng: -47.7975 },
    terminal,
  ];
  const projected = projectVehiclesOntoStops(
    [{ vehicleId: "LOOP-1", lat: -15.7975, lng: -47.795, observedAt: freshAt }],
    stops,
    loop,
    now,
  );
  assert.equal(projected.length, 1);
  assert.equal(projected[0].afterStopIndex, 1);
  assert.equal(projected[0].nextStopIndex, 2);
  assert.equal(stopsAwayFrom(projected[0], stops, terminal.stopId), 0);

  // The first stop is nearer the end of the drawn line, and buses leave and arrive by the same street.
  const near = [{ ...terminal, lat: -15.8, lng: -47.7999 }, stops[1], terminal];
  const buses = [1, 3].map((seq) => ({ vehicleId: `SEQ-${seq}`, seq, lat: -15.8, lng: -47.7999, observedAt: freshAt }));
  assert.deepEqual(
    projectVehiclesOntoStops([{ ...buses[0], seq: 2 }, buses[1]], near, loop, now).map((bus) => [bus.vehicleId, bus.nextStopIndex]),
    [["SEQ-1", 1], ["SEQ-3", 2]],
  );
});

test("nearestStop is the closest one to board at, within walking distance", () => {
  const near = nearestStop(CORRIDOR_STOPS, { lat: -15.794, lng: -47.881 });
  assert.equal(near?.index, 2);
  assert.ok(near && near.meters > 100 && near.meters < 200);
  assert.equal(nearestStop(CORRIDOR_STOPS, { lat: -15.815, lng: -47.88 }), null, "só o ponto final, onde ninguém embarca");
  assert.equal(nearestStop([], { lat: -15.794, lng: -47.881 }), null);
});

test("analyzeLineHeadway tells the time between buses and distinguishes bunching", () => {
  // A stop every 400 m: a bus takes about 2.5 min per km.
  const buses = (...meters: number[]) => meters.map((along) => ({ along, afterStopIndex: Math.floor(along / 400) }));

  assert.equal(analyzeLineHeadway([]), null);
  assert.equal(analyzeLineHeadway(buses(1000)), null);

  const regular = analyzeLineHeadway(buses(1000, 5000, 9000));
  assert.ok(regular);
  assert.equal(regular.vehicleCount, 3);
  assert.equal(regular.bunched, false);
  assert.equal(regular.bunchedCount, 0);
  assert.equal(regular.averageIntervalMinutes, 10);
  assert.equal(regular.largestGapMinutes, 10);
  assert.match(regular.summary, /Intervalo atual ~10 min/);

  // The same distance takes less time on a road without stops.
  assert.equal(analyzeLineHeadway([{ along: 0, afterStopIndex: 3 }, { along: 10_000, afterStopIndex: 3 }])?.averageIntervalMinutes, 10);

  const bunched = analyzeLineHeadway(buses(1000, 1200, 7200));
  assert.ok(bunched);
  assert.equal(bunched.vehicleCount, 3);
  assert.equal(bunched.bunched, true);
  assert.equal(bunched.bunchedCount, 2);
  assert.match(bunched.summary, /2 ônibus circulando juntos — maior intervalo ~15 min/);

  const convoyOnly = analyzeLineHeadway(buses(2000, 2100));
  assert.ok(convoyOnly);
  assert.equal(convoyOnly.bunched, true);
  assert.equal(convoyOnly.bunchedCount, 2);
});

test("analyzeArrivalsHeadway detects bunched arrivals followed by a large gap vs regular service", () => {
  const base = Date.parse("2026-12-27T10:00:00.000Z");
  const at = (minutes: number) => ({
    minutes,
    arrivalAt: new Date(base + minutes * 60_000).toISOString(),
  });

  assert.equal(analyzeArrivalsHeadway([at(4)]), null);

  const regular = analyzeArrivalsHeadway([at(4), at(16), at(28)]);
  assert.ok(regular);
  assert.equal(regular.bunched, false);
  assert.equal(regular.averageIntervalMinutes, 12);
  assert.equal(regular.largestGapMinutes, 12);

  const bunched = analyzeArrivalsHeadway([at(3), at(4), at(20)]);
  assert.ok(bunched);
  assert.equal(bunched.bunched, true);
  assert.equal(bunched.bunchedCount, 2);
  assert.equal(bunched.largestGapMinutes, 16);
  assert.match(bunched.summary, /Comboio previsto/);

  // Works even when only `minutes` is provided without timestamps
  const bunchedMinutesOnly = analyzeArrivalsHeadway([
    { minutes: 2 },
    { minutes: 4 },
    { minutes: 18 },
  ]);
  assert.ok(bunchedMinutesOnly);
  assert.equal(bunchedMinutesOnly.bunched, true);
  assert.equal(bunchedMinutesOnly.largestGapMinutes, 14);
});

test("getStopBoardArrivals validates stopId and requests /stops/:stopId/arrivals without routeId", async () => {
  await assert.rejects(() => getStopBoardArrivals(0), RangeError);
  await assert.rejects(() => getStopBoardArrivals(-5), RangeError);
  await assert.rejects(() => getStopBoardArrivals(1.5), RangeError);

  const requestedUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        stopId: "12345",
        arrivals: [],
        realtimeStatus: "available",
        calculatedAt: "2026-12-27T10:00:00.000Z",
        notice: "",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const res = await getStopBoardArrivals(12345);
    assert.equal(res.stopId, "12345");
    assert.equal(requestedUrls.length, 1);
    assert.match(requestedUrls[0], /\/stops\/12345\/arrivals\?live=true$/);
    assert.equal(requestedUrls[0].includes("routeId"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("favorite-stops validates fields, deduplicates by stopId, enforces limit 12, filters storage events, and falls back to memory", () => {
  assert.deepEqual(readFavoriteStopsOnServer(), []);

  assert.equal(
    isValidFavoriteStop({ stopId: 100, name: "Rodoviária", lat: -15.79, lng: -47.88, lines: ["0.110"] }),
    true,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: 0, name: "Zero", lat: -15.79, lng: -47.88, lines: [] }),
    false,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: -10, name: "Neg", lat: -15.79, lng: -47.88, lines: [] }),
    false,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: 1.5, name: "Float", lat: -15.79, lng: -47.88, lines: [] }),
    false,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: 100, name: "   ", lat: -15.79, lng: -47.88, lines: [] }),
    false,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: 100, name: "Null Island", lat: 0, lng: 0, lines: [] }),
    false,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: 100, name: "Bad lat", lat: 95, lng: -47.88, lines: [] }),
    false,
  );
  assert.equal(
    isValidFavoriteStop({ stopId: 100, name: "Bad lines", lat: -15.79, lng: -47.88, lines: "0.110" }),
    false,
  );

  const env = installMockBrowserStorage();
  resetFavoriteStopsCacheForTests();
  try {
    // Rejects invalid stop
    assert.deepEqual(
      toggleFavoriteStop({ stopId: -1, name: "Inválido", lat: -15.79, lng: -47.88 }),
      { saved: false, evicted: null, persisted: false },
    );

    // Deduplicates corrupted/duplicate storage entries on read
    env.backing.set(
      "antiwalk-favorite-stops",
      JSON.stringify([
        { stopId: 500, name: "  Ponto A  ", lat: -15.79, lng: -47.88, lines: ["0.110", " 0.110 ", "", "0.114"] },
        { stopId: 500, name: "Ponto A duplicado", lat: -15.79, lng: -47.88, lines: ["9.999"] },
        { stopId: -2, name: "Inválido", lat: -15.79, lng: -47.88, lines: [] },
      ]),
    );
    const loaded = readFavoriteStops();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].name, "Ponto A");
    assert.deepEqual(loaded[0].lines, ["0.110", "0.114"]);
    assert.equal(isFavoriteStop(500), true);

    // Toggle existing removes it
    const removed = toggleFavoriteStop({ stopId: 500, name: "Ponto A", lat: -15.79, lng: -47.88 });
    assert.deepEqual(removed, { saved: false, evicted: null, persisted: true });
    assert.equal(readFavoriteStops().length, 0);

    // Fill up to MAX_FAVORITE_STOPS (12) and verify eviction of the oldest
    for (let i = 1; i <= MAX_FAVORITE_STOPS; i++) {
      const res = toggleFavoriteStop({
        stopId: i,
        name: `Ponto ${i}`,
        lat: -15.75 - i * 0.001,
        lng: -47.88,
        lines: [`0.${i}`],
      });
      assert.equal(res.saved, true);
      assert.equal(res.evicted, null);
      assert.equal(res.persisted, true);
    }
    assert.equal(readFavoriteStops().length, MAX_FAVORITE_STOPS);

    const overflow = toggleFavoriteStop({
      stopId: 999,
      name: "Ponto Novo",
      lat: -15.81,
      lng: -47.89,
      lines: ["0.999"],
    });
    assert.equal(overflow.saved, true);
    assert.equal(overflow.persisted, true);
    assert.equal(overflow.evicted?.stopId, 1);
    assert.equal(readFavoriteStops().length, MAX_FAVORITE_STOPS);
    assert.equal(readFavoriteStops()[0].stopId, 999);

    // Explicit removeFavoriteStop
    assert.equal(removeFavoriteStop(999), true);
    assert.equal(isFavoriteStop(999), false);

    // Storage listener filters by e.key
    let notifications = 0;
    const unsub = subscribeFavoriteStops(() => {
      notifications++;
    });
    globalThis.window.dispatchEvent(Object.assign(new Event("storage"), { key: "other-key" }));
    assert.equal(notifications, 0);
    globalThis.window.dispatchEvent(
      Object.assign(new Event("storage"), { key: "antiwalk-favorite-stops" }),
    );
    assert.equal(notifications, 1);
    unsub();
  } finally {
    env.restore();
    resetFavoriteStopsCacheForTests();
  }

  // Fallback in-memory when localStorage throws
  const blocked = installMockBrowserStorage({ throwOnSet: true });
  resetFavoriteStopsCacheForTests();
  try {
    let notified = 0;
    const unsub = subscribeFavoriteStops(() => {
      notified++;
    });
    const res = toggleFavoriteStop({
      stopId: 777,
      name: "Ponto Memória",
      lat: -15.79,
      lng: -47.88,
      lines: ["0.110"],
    });
    assert.deepEqual(res, { saved: true, evicted: null, persisted: false });
    assert.equal(notified, 1);
    assert.equal(readFavoriteStops().length, 1);
    assert.equal(readFavoriteStops()[0].stopId, 777);
    unsub();
  } finally {
    blocked.restore();
    resetFavoriteStopsCacheForTests();
  }
});
