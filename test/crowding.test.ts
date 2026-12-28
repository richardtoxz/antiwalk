import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  CROWDING_TTL_MS,
  crowdingAgeLabel,
  crowdingAriaLabel,
  crowdingErrorMessage,
  crowdingLabel,
  crowdingReportsLabel,
  crowdingSummaryLabel,
  getActiveCrowding,
  getVehicleCrowding,
  isCrowdingExpired,
  isValidCrowdingVehicleId,
  parseCrowding,
  pickFresherCrowding,
  reportVehicleCrowding,
} from "../lib/transport/crowding.ts";
import { HttpError } from "../lib/transport/http.ts";
import { parseBusRealtimeMessage } from "../lib/transport/realtime.ts";
import { vehiclePopup } from "../lib/map/features.ts";

const BASE_TIME = Date.parse("2026-12-28T03:30:00.000Z");

function makeCrowding(
  level: "empty" | "moderate" | "crowded" = "moderate",
  offsetMs = 0,
  reports = 2,
  ttlMs = CROWDING_TTL_MS,
) {
  const updatedMs = BASE_TIME + offsetMs;
  return {
    level,
    reports,
    updatedAt: new Date(updatedMs).toISOString(),
    expiresAt: new Date(updatedMs + ttlMs).toISOString(),
  };
}

function mockFetch(t: TestContext, replies: Array<Response | Error>) {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    calls.push({
      path: new URL(url).pathname,
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next ?? Response.json({ vehicleId: "235661", crowding: null });
  });
  return calls;
}

test("parseCrowding validates network payloads and rejects malformed data", () => {
  const valid = makeCrowding("crowded", 0, 3);
  assert.deepEqual(parseCrowding(valid), valid);

  assert.equal(parseCrowding(null), null);
  assert.equal(parseCrowding(undefined), null);
  assert.equal(parseCrowding([]), null);
  assert.equal(parseCrowding({ ...valid, level: "full" }), null);
  assert.equal(parseCrowding({ ...valid, reports: 0 }), null);
  assert.equal(parseCrowding({ ...valid, reports: 1.5 }), null);
  assert.equal(parseCrowding({ ...valid, updatedAt: "not-a-date" }), null);
  assert.equal(parseCrowding({ ...valid, expiresAt: valid.updatedAt }), null);
  assert.equal(
    parseCrowding({
      ...valid,
      expiresAt: new Date(BASE_TIME - 1000).toISOString(),
    }),
    null,
  );
});

test("crowding expires strictly at 18 minutes or expiresAt, whichever comes first", () => {
  const reading = makeCrowding("empty", 0, 1);

  assert.equal(isCrowdingExpired(reading, BASE_TIME), false);
  assert.equal(isCrowdingExpired(reading, BASE_TIME + CROWDING_TTL_MS - 1), false);
  assert.equal(isCrowdingExpired(reading, BASE_TIME + CROWDING_TTL_MS), true);
  assert.equal(getActiveCrowding(reading, BASE_TIME + CROWDING_TTL_MS), null);
  assert.deepEqual(
    getActiveCrowding(reading, BASE_TIME + CROWDING_TTL_MS - 1000),
    reading,
  );

  // Even if server returns an expiresAt > 18 minutes, enforce the 18-minute cap.
  const longExpiry = makeCrowding("crowded", 0, 1, 60 * 60_000);
  assert.equal(isCrowdingExpired(longExpiry, BASE_TIME + CROWDING_TTL_MS), true);

  // If expiresAt is earlier than 18 minutes, honor expiresAt.
  const shortExpiry = makeCrowding("moderate", 0, 1, 5 * 60_000);
  assert.equal(isCrowdingExpired(shortExpiry, BASE_TIME + 5 * 60_000), true);
  assert.equal(isCrowdingExpired(shortExpiry, BASE_TIME + 5 * 60_000 - 1), false);
});

test("pickFresherCrowding prefers active newer reports and ignores expired ones", () => {
  const older = makeCrowding("empty", 0, 1);
  const newer = makeCrowding("crowded", 120_000, 1);
  const expired = makeCrowding("moderate", -20 * 60_000, 5);
  const now = BASE_TIME + 180_000;

  assert.deepEqual(pickFresherCrowding(older, newer, now), newer);
  assert.deepEqual(pickFresherCrowding(newer, older, now), newer);
  assert.deepEqual(pickFresherCrowding(expired, older, now), older);
  assert.equal(pickFresherCrowding(expired, null, now), null);

  // Tie-break same timestamp on higher report count.
  const fewer = makeCrowding("moderate", 120_000, 1);
  const more = makeCrowding("moderate", 120_000, 4);
  assert.deepEqual(pickFresherCrowding(fewer, more, now), more);
});

test("Portuguese wording helpers format levels, ages, and aria labels cleanly", () => {
  assert.equal(crowdingLabel("empty"), "Vazio");
  assert.equal(crowdingLabel("moderate"), "Moderado");
  assert.equal(crowdingLabel("crowded"), "Lotado");
  assert.equal(crowdingReportsLabel(1), "1 relato");
  assert.equal(crowdingReportsLabel(3), "3 relatos");

  const c = makeCrowding("moderate", 0, 2);
  assert.equal(crowdingAgeLabel(c, BASE_TIME + 25_000), "agora");
  assert.equal(crowdingAgeLabel(c, BASE_TIME - 5_000), "agora");
  assert.equal(crowdingAgeLabel(c, BASE_TIME + 4 * 60_000), "há 4 min");
  assert.equal(crowdingSummaryLabel(c, BASE_TIME + 4 * 60_000), "Moderado · há 4 min");
  assert.equal(
    crowdingAriaLabel(c, BASE_TIME + 4 * 60_000),
    "Lotação: Moderado, há 4 min, 2 relatos",
  );
});

test("vehicle ID validation and GET/POST crowding client handle responses and errors", async (t) => {
  assert.equal(isValidCrowdingVehicleId("235661"), true);
  assert.equal(isValidCrowdingVehicleId("DF-12.3_4"), true);
  assert.equal(isValidCrowdingVehicleId(""), false);
  assert.equal(isValidCrowdingVehicleId("bad/id"), false);

  const active = makeCrowding("crowded", 0, 2);
  const calls = mockFetch(t, [
    Response.json({ vehicleId: "235661", crowding: active }),
    Response.json({ error: "not found" }, { status: 404 }),
    Response.json({ error: "unavailable" }, { status: 503 }),
    Response.json({ vehicleId: "235661", crowding: active }),
    Response.json({ vehicleId: "235661", crowding: active }),
    Response.json({ error: "Atualize as posições antes de informar a lotação deste veículo." }, { status: 409 }),
  ]);

  assert.deepEqual(await getVehicleCrowding("235661"), active);
  assert.equal(await getVehicleCrowding("235661"), null);
  assert.equal(await getVehicleCrowding("235661"), null);
  assert.equal(await getVehicleCrowding("bad/id"), null);

  assert.deepEqual(await reportVehicleCrowding("235661", "crowded"), active);
  assert.deepEqual(await reportVehicleCrowding("235661", "empty", "ts-token"), active);
  await assert.rejects(reportVehicleCrowding("235661", "moderate"), { status: 409 });

  assert.deepEqual(calls, [
    { path: "/vehicles/235661/crowding", method: "GET", body: null },
    { path: "/vehicles/235661/crowding", method: "GET", body: null },
    { path: "/vehicles/235661/crowding", method: "GET", body: null },
    { path: "/vehicles/235661/crowding", method: "POST", body: { level: "crowded" } },
    {
      path: "/vehicles/235661/crowding",
      method: "POST",
      body: { level: "empty", "cf-turnstile-response": "ts-token" },
    },
    { path: "/vehicles/235661/crowding", method: "POST", body: { level: "moderate" } },
  ]);
});

test("crowdingErrorMessage maps all documented HTTP statuses cleanly", () => {
  assert.match(crowdingErrorMessage(new HttpError("net", 0, null)), /Sem conexão/);
  assert.match(crowdingErrorMessage(new HttpError("bad", 400, null)), /validar/);
  assert.match(crowdingErrorMessage(new HttpError("forbidden", 403, null)), /segurança/);
  assert.equal(
    crowdingErrorMessage(new HttpError("stale", 409, { error: "Atualize as posições." })),
    "Atualize as posições.",
  );
  assert.match(crowdingErrorMessage(new HttpError("stale", 409, null)), /posição recente/);
  assert.match(crowdingErrorMessage(new HttpError("limit", 429, null)), /Muitos relatos/);
  assert.match(
    crowdingErrorMessage(new HttpError("off", 503, { error: "Config internal detail" })),
    /indisponíveis no momento/,
  );
});

test("SSE realtime parsing sanitizes crowding and map popup omits expired crowding", () => {
  const valid = makeCrowding("empty", 0, 1);
  const parsed = parseBusRealtimeMessage({
    topic: "mobilibus:route:685437",
    data: {
      tripId: 3695978,
      vehicles: [
        { vehicleId: "1", lat: -15.79, lng: -47.88, crowding: valid },
        { vehicleId: "2", lat: -15.80, lng: -47.89, crowding: { level: "invalid", reports: 1 } },
      ],
      timestamp: "2026-12-28T03:30:00.000Z",
    },
  });
  assert.equal(parsed?.kind, "vehicles");
  if (parsed?.kind === "vehicles") {
    assert.deepEqual(parsed.trips["3695978"][0].crowding, valid);
    assert.equal(parsed.trips["3695978"][1].crowding, null);
  }

  const freshHtml = vehiclePopup(
    {
      vehicleId: "1",
      lat: -15.79,
      lng: -47.88,
      observedAt: new Date(BASE_TIME).toISOString(),
      lineShortName: "0.224",
      crowding: valid,
    },
    BASE_TIME + 2 * 60_000,
  );
  assert.ok(freshHtml.includes("Lotação: Vazio"));
  assert.ok(freshHtml.includes("há 2 min"));

  const expiredHtml = vehiclePopup(
    {
      vehicleId: "1",
      lat: -15.79,
      lng: -47.88,
      observedAt: new Date(BASE_TIME).toISOString(),
      lineShortName: "0.224",
      crowding: valid,
    },
    BASE_TIME + CROWDING_TTL_MS,
  );
  assert.ok(!expiredHtml.includes("Lotação:"));
});
