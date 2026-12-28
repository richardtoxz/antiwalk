import test from "node:test";
import assert from "node:assert/strict";
import {
  formatRouteReliability,
  getRouteReliability,
  parseRouteReliability,
  type RouteReliability,
} from "../lib/transport/reliability.ts";

function makeReliability(overrides: Partial<RouteReliability> = {}): RouteReliability {
  return {
    hour: 8,
    dayType: "weekday",
    observedDays: 14,
    delaySamples: 30,
    meanDelaySeconds: null,
    headwaySamples: 20,
    meanHeadwaySeconds: null,
    windowDays: 28,
    ...overrides,
  };
}

test("parseRouteReliability validates shape, dayType, hour, and sanitizes invalid means", () => {
  assert.equal(parseRouteReliability(null), null);
  assert.equal(parseRouteReliability({}), null);
  assert.equal(parseRouteReliability({ hour: 24, dayType: "weekday" }), null);
  assert.equal(parseRouteReliability({ hour: -1, dayType: "weekday" }), null);
  assert.equal(parseRouteReliability({ hour: 8, dayType: "holiday" }), null);

  const parsed = parseRouteReliability({
    routeId: 685437,
    tripId: 3695978,
    hour: 0,
    dayType: "weekday",
    windowDays: 28,
    observedDays: 12,
    delaySamples: 18,
    meanDelaySeconds: 420,
    headwaySamples: 10,
    meanHeadwaySeconds: 840,
  });
  assert.ok(parsed);
  assert.equal(parsed.routeId, 685437);
  assert.equal(parsed.tripId, 3695978);
  assert.equal(parsed.meanDelaySeconds, 420);
  assert.equal(parsed.meanHeadwaySeconds, 840);
  assert.equal(parsed.observedDays, 12);

  // Non-positive headway and NaN/Infinity values become null
  const sanitized = parseRouteReliability({
    hour: 18,
    dayType: "saturday",
    observedDays: 5,
    delaySamples: 4,
    meanDelaySeconds: Number.NaN,
    headwaySamples: 2,
    meanHeadwaySeconds: -30,
    windowDays: 28,
  });
  assert.ok(sanitized);
  assert.equal(sanitized.meanDelaySeconds, null);
  assert.equal(sanitized.meanHeadwaySeconds, null);
});

test("formatRouteReliability returns null when both means are null", () => {
  assert.equal(formatRouteReliability(null), null);
  assert.equal(formatRouteReliability(undefined), null);
  assert.equal(
    formatRouteReliability(
      makeReliability({ meanDelaySeconds: null, meanHeadwaySeconds: null }),
    ),
    null,
  );
});

test("formatRouteReliability handles delayed, on-time, early, headway-only, and days basis wording", () => {
  // Delayed + headway
  const delayedBoth = formatRouteReliability(
    makeReliability({
      meanDelaySeconds: 420,
      meanHeadwaySeconds: 840,
      observedDays: 14,
    }),
  );
  assert.deepEqual(delayedBoth, {
    summary: "Neste horário costuma atrasar 7 min · passa a cada 14 min",
    basis: "com base em 14 dias",
    tone: "delayed",
  });

  // Under 1 minute (+59s, 0s, -59s) counts as "costuma ser pontual"
  for (const seconds of [0, 30, 59, -30, -59]) {
    const onTime = formatRouteReliability(
      makeReliability({
        meanDelaySeconds: seconds,
        meanHeadwaySeconds: 720,
        observedDays: 1,
      }),
    );
    assert.deepEqual(onTime, {
      summary: "Neste horário costuma ser pontual · passa a cada 12 min",
      basis: "com base em 1 dia",
      tone: "ontime",
    });
  }

  // Negative >= 1 minute means early
  const early = formatRouteReliability(
    makeReliability({
      meanDelaySeconds: -180,
      meanHeadwaySeconds: null,
      observedDays: 6,
    }),
  );
  assert.deepEqual(early, {
    summary: "Neste horário costuma adiantar 3 min",
    basis: "com base em 6 dias",
    tone: "early",
  });

  // Headway only (delay null), 0 observedDays omits basis
  const headwayOnly = formatRouteReliability(
    makeReliability({
      meanDelaySeconds: null,
      meanHeadwaySeconds: 900,
      observedDays: 0,
    }),
  );
  assert.deepEqual(headwayOnly, {
    summary: "Neste horário passa a cada 15 min",
    basis: null,
    tone: "neutral",
  });
});

test("getRouteReliability validates routeId and encodes optional tripId", async () => {
  await assert.rejects(() => getRouteReliability(0), RangeError);
  await assert.rejects(() => getRouteReliability(-10), RangeError);

  const requestedUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        routeId: 685437,
        tripId: 3695978,
        hour: 8,
        dayType: "weekday",
        observedDays: 10,
        delaySamples: 20,
        meanDelaySeconds: 240,
        headwaySamples: 15,
        meanHeadwaySeconds: 600,
        windowDays: 28,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const withoutTrip = await getRouteReliability(685437);
    assert.ok(withoutTrip);
    assert.match(requestedUrls[0], /\/routes\/685437\/reliability$/);

    const withTrip = await getRouteReliability(685437, 3695978);
    assert.ok(withTrip);
    assert.match(requestedUrls[1], /\/routes\/685437\/reliability\?tripId=3695978$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
