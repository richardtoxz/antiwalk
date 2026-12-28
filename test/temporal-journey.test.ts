import test from "node:test";
import assert from "node:assert/strict";
import {
  getJourneys,
  getLocationServices,
  placeKindLabel,
  clockWithDay,
  journeyErrorMessage,
  pageFrom,
  timeWithDay,
  type JourneyLeg,
  type JourneyOption,
  type Place,
} from "../lib/transport/journeys.ts";
import { resetConnectionForTests } from "../lib/transport/connection.ts";
import { HttpError } from "../lib/transport/http.ts";
import {
  formatDistanceMeters,
  getOptionBikeMeters,
  getOptionDepartureAt,
  getTransferForLegIndex,
  summarizeJourneyFare,
} from "../lib/navigation/journey-fare.ts";
import { formatJourneyShareText } from "../lib/navigation/journey-share.ts";
import {
  BIKE_LEG_COLOR,
  computeJourneyBadges,
  computeLegProportions,
  getLegDurationMinutes,
  getLegStopsCount,
  resolveLegColor,
} from "../app/components/journey/journey-metrics.ts";
import {
  MAX_DEPARTURE_FUTURE_MS,
  METRO_REALTIME_HORIZON_MS,
  MIN_DEPARTURE_PAST_GRACE_MS,
  computeJourneyTimePresetMs,
  getMetroScheduleNoticeKind,
  isJourneyTimeWithinBackendWindow,
  parseLocalDateTimeValue,
  toLocalDateTimeValue,
} from "../app/components/journey/journey-time-helpers.ts";

function makePlace(
  name: string,
  lat = -15.7939,
  lng = -47.8828,
  extra: Partial<Place> = {},
): Place {
  return { name, lat, lng, ...extra };
}

function makeLeg(
  mode: JourneyLeg["mode"],
  departureAt: string,
  arrivalAt: string,
  extra: Partial<JourneyLeg> = {},
): JourneyLeg {
  return {
    mode,
    from: makePlace("Origem"),
    to: makePlace("Destino"),
    departureAt,
    arrivalAt,
    source: "scheduled",
    path: [],
    ...extra,
  };
}

function makeOption(overrides: Partial<JourneyOption> = {}): JourneyOption {
  return {
    id: "option-1",
    departureAt: "2026-12-27T17:00:00.000Z",
    arrivalAt: "2026-12-27T17:40:00.000Z",
    durationMinutes: 40,
    transfers: 0,
    walkMeters: 250,
    bikeMeters: 0,
    baseFare: 5.5,
    tightConnection: false,
    legs: [
      makeLeg("walk", "2026-12-27T17:00:00.000Z", "2026-12-27T17:03:00.000Z", {
        distanceMeters: 250,
      }),
      makeLeg("bus", "2026-12-27T17:03:00.000Z", "2026-12-27T17:40:00.000Z", {
        line: "0.110",
        fare: 5.5,
      }),
    ],
    ...overrides,
  };
}

test("getLocationServices handles legacy and temporalPlanning responses", async () => {
  const originalFetch = globalThis.fetch;
  const responses = [
    { addresses: true, walking: true },
    { addresses: false, walking: false, temporalPlanning: true },
  ];

  globalThis.fetch = async () =>
    new Response(JSON.stringify(responses.shift()), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  try {
    const legacy = await getLocationServices();
    assert.equal(legacy.addresses, true);
    assert.equal(legacy.walking, true);
    assert.equal(legacy.temporalPlanning, undefined);

    const temporal = await getLocationServices();
    assert.equal(temporal.addresses, false);
    assert.equal(temporal.walking, false);
    assert.equal(temporal.temporalPlanning, true);
  } finally {
    globalThis.fetch = originalFetch;
    resetConnectionForTests();
  }
});

test("getJourneys builds Pacote D payloads safely and preserves backwards compatibility", async () => {
  const originalFetch = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];

  globalThis.fetch = async (_input, init) => {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    bodies.push(JSON.parse(raw) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        options: [],
        coverage: { state: "ready", indexed: 100, total: 100, failed: 0, stale: false },
        notices: [],
        metroAvailable: true,
        metroSource: "estimated",
        bikeStatus: "not_requested",
        areaStatus: "not_requested",
        calculatedAt: "2026-12-27T15:00:00.000Z",
        departureAt: null,
        arriveBy: null,
        pagination: { earlier: null, later: null },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  try {
    const origin = makePlace("Rodoviária", -15.7939, -47.8828);
    const dest = makePlace("Águas Claras", -15.8401, -48.0282);

    // 1. Legacy positional call never sends arriveBy, page, or includeBike
    await getJourneys(origin, dest, 800, undefined, "tok-1", "2026-12-27T15:30:00.000Z");
    assert.deepEqual(Object.keys(bodies[0]).sort(), [
      "cf-turnstile-response",
      "departureAt",
      "destination",
      "maxWalkMeters",
      "origin",
    ]);
    assert.equal(bodies[0].departureAt, "2026-12-27T15:30:00.000Z");

    // 2. arriveBy without departureAt
    await getJourneys(origin, dest, 800, undefined, undefined, undefined, {
      arriveBy: "2026-12-27T18:00:00.000Z",
    });
    assert.equal(bodies[1].arriveBy, "2026-12-27T18:00:00.000Z");
    assert.equal("departureAt" in bodies[1], false);
    assert.equal("page" in bodies[1], false);
    assert.equal("includeBike" in bodies[1], false);

    // 3. Never sends both departureAt and arriveBy even if both are supplied
    await getJourneys(
      origin,
      dest,
      800,
      undefined,
      undefined,
      "2026-12-27T16:00:00.000Z",
      { arriveBy: "2026-12-27T18:00:00.000Z" },
    );
    assert.equal(bodies[2].arriveBy, "2026-12-27T18:00:00.000Z");
    assert.equal("departureAt" in bodies[2], false);

    // 4. page cursor omits top-level departureAt and arriveBy while preserving page.arriveBy
    await getJourneys(
      origin,
      dest,
      800,
      undefined,
      "tok-page",
      "2026-12-27T16:00:00.000Z",
      {
        arriveBy: "2026-12-27T18:00:00.000Z",
        page: {
          direction: "earlier",
          departureAt: "2026-12-27T17:10:00.000Z",
          arriveBy: "2026-12-27T18:00:00.000Z",
        },
        includeBike: true,
      },
    );
    assert.deepEqual(bodies[3].page, {
      direction: "earlier",
      departureAt: "2026-12-27T17:10:00.000Z",
      arriveBy: "2026-12-27T18:00:00.000Z",
    });
    assert.equal("departureAt" in bodies[3], false);
    assert.equal("arriveBy" in bodies[3], false);
    assert.equal(bodies[3].includeBike, true);
    assert.equal(bodies[3]["cf-turnstile-response"], "tok-page");

    // 5. includeBike: false is omitted from payload
    await getJourneys(origin, dest, 800, undefined, undefined, undefined, {
      includeBike: false,
    });
    assert.equal("includeBike" in bodies[4], false);

    // 6. Invalid page cursor (invalid arriveBy inside page) is ignored safely
    await getJourneys(origin, dest, 800, undefined, undefined, undefined, {
      page: {
        direction: "later",
        departureAt: "2026-12-27T17:10:00.000Z",
        arriveBy: "invalid-date",
      },
    });
    assert.equal("page" in bodies[5], false);
  } finally {
    globalThis.fetch = originalFetch;
    resetConnectionForTests();
  }
});

test("bike legs work across metrics, proportions, badges, placeKindLabel, and sharing", () => {
  assert.equal(placeKindLabel({ kind: "bike" }), "Estação Bike Brasília");

  const bikeLeg = makeLeg(
    "bike",
    "2026-12-27T17:02:00.000Z",
    "2026-12-27T17:09:00.000Z",
    {
      from: makePlace("Estação 108 Sul", -15.81, -47.9, {
        kind: "bike",
        stationId: "st-1",
        bikesAvailable: 6,
      }),
      to: makePlace("Estação Rodoviária", -15.794, -47.883, {
        kind: "bike",
        stationId: "st-2",
        docksAvailable: 9,
      }),
      distanceMeters: 1200,
      source: "estimated",
      provider: "Bike Brasília",
      bikeRoute: "approximate",
    },
  );

  assert.deepEqual(resolveLegColor(bikeLeg), { color: BIKE_LEG_COLOR });
  assert.equal(getLegStopsCount(bikeLeg), null);
  assert.equal(getLegDurationMinutes(bikeLeg), 7);

  // Fallback duration when timestamps are invalid uses ~15 km/h + 2 min docking
  assert.equal(
    getLegDurationMinutes({
      ...bikeLeg,
      departureAt: "invalid",
      arrivalAt: "invalid",
      distanceMeters: 1500,
    }),
    8,
  );

  const bikeTransitOption = makeOption({
    id: "bike-opt",
    departureAt: "2026-12-27T17:00:00.000Z",
    arrivalAt: "2026-12-27T17:32:00.000Z",
    durationMinutes: 32,
    transfers: 0,
    walkMeters: 220,
    bikeMeters: 1200,
    baseFare: 5.5,
    fareDetails: {
      currency: "BRL",
      payment: "mobilidade",
      estimated: true,
      fullFare: 5.5,
      savings: 0,
      freeBoardings: 0,
      integrated: false,
      transfers: [],
      bikeRentalExcluded: true,
    },
    legs: [
      makeLeg("walk", "2026-12-27T17:00:00.000Z", "2026-12-27T17:02:00.000Z", {
        from: makePlace("SQS 108"),
        to: makePlace("Estação 108 Sul"),
        distanceMeters: 120,
      }),
      bikeLeg,
      makeLeg("walk", "2026-12-27T17:09:00.000Z", "2026-12-27T17:10:00.000Z", {
        from: makePlace("Estação Rodoviária"),
        to: makePlace("Estação Central"),
        distanceMeters: 100,
      }),
      makeLeg("metro", "2026-12-27T17:12:00.000Z", "2026-12-27T17:32:00.000Z", {
        line: "Metrô",
        headsign: "Samambaia",
        from: makePlace("Estação Central", -15.7939, -47.8828, {
          kind: "metro",
          stationCode: "CTL",
        }),
        to: makePlace("Estação Águas Claras", -15.8401, -48.0282, {
          kind: "metro",
          stationCode: "CLA",
        }),
        source: "estimated",
        fare: 5.5,
      }),
    ],
  });

  const proportions = computeLegProportions(bikeTransitOption);
  assert.equal(proportions.length, 4);
  assert.equal(
    proportions.reduce((acc, item) => acc + item.percent, 0),
    100,
  );
  assert.equal(proportions[1].mode, "bike");
  assert.equal(proportions[1].color, BIKE_LEG_COLOR);
  assert.equal(proportions[1].label, "1,2 km de bike");
  assert.equal(getOptionBikeMeters(bikeTransitOption), 1200);
  assert.equal(
    getOptionBikeMeters({ ...bikeTransitOption, bikeMeters: undefined }),
    1200,
  );
  assert.equal(
    getOptionDepartureAt(bikeTransitOption),
    "2026-12-27T17:00:00.000Z",
  );
  assert.equal(
    getOptionDepartureAt({ ...bikeTransitOption, departureAt: undefined }),
    "2026-12-27T17:00:00.000Z",
  );

  const badges = computeJourneyBadges([bikeTransitOption]);
  assert.deepEqual(
    badges["bike-opt"].map((b) => b.label),
    ["Mais rápida", "Direto"],
  );

  const shareText = formatJourneyShareText(
    bikeTransitOption,
    "SQS 108",
    "Estação Águas Claras",
  );
  assert.match(shareText, /1,2 km de bike/);
  assert.match(shareText, /aluguel do Bike Brasília à parte/);
  assert.match(
    shareText,
    /2\. Bike Brasília \(1,2 km\): Estação 108 Sul → Estação Rodoviária \(14:02–14:09\)/,
  );
  assert.match(shareText, /grade estimada/);
});

test("integrated DF fare, savings, DFTrans areas, Vai de Graça, and walk-only options format accurately", () => {
  assert.equal(formatDistanceMeters(0), "0 m");
  assert.equal(formatDistanceMeters(450), "450 m");
  assert.equal(formatDistanceMeters(1000), "1 km");
  assert.equal(formatDistanceMeters(1250), "1,3 km");

  // 1. Integrated bus + metro with Cartão Mobilidade and DFTrans integration area
  const integratedOpt = makeOption({
    transfers: 1,
    baseFare: 5.5,
    fareDetails: {
      currency: "BRL",
      payment: "mobilidade",
      estimated: true,
      fullFare: 11,
      savings: 5.5,
      freeBoardings: 0,
      integrated: true,
      transfers: [
        {
          integrated: true,
          area: {
            id: "area-rodo",
            name: "Rodoviária do Plano Piloto",
            modal: "bus-metro",
          },
        },
      ],
      bikeRentalExcluded: false,
    },
    legs: [
      makeLeg("walk", "2026-12-27T17:00:00.000Z", "2026-12-27T17:03:00.000Z", {
        distanceMeters: 200,
      }),
      makeLeg("bus", "2026-12-27T17:03:00.000Z", "2026-12-27T17:20:00.000Z", {
        line: "0.110",
        fare: 5.5,
      }),
      makeLeg("walk", "2026-12-27T17:20:00.000Z", "2026-12-27T17:23:00.000Z", {
        distanceMeters: 150,
      }),
      makeLeg("metro", "2026-12-27T17:24:00.000Z", "2026-12-27T17:45:00.000Z", {
        line: "Metrô",
        fare: 5.5,
      }),
    ],
  });

  const integratedSummary = summarizeJourneyFare(integratedOpt);
  assert.deepEqual(integratedSummary, {
    formattedFare: "R$ 5,50",
    formattedFullFare: "R$ 11,00",
    formattedSavings: "R$ 5,50",
    integrated: true,
    vaiDeGraca: false,
    freeBoardings: 0,
    usesMobilidadeCard: true,
    bikeRentalExcluded: false,
    integrationAreas: ["Rodoviária do Plano Piloto"],
  });

  // Transfer lookup maps specifically to the connecting transit leg (index 3)
  assert.equal(getTransferForLegIndex(integratedOpt, 0), null);
  assert.equal(getTransferForLegIndex(integratedOpt, 1), null);
  assert.equal(getTransferForLegIndex(integratedOpt, 2), null);
  assert.deepEqual(getTransferForLegIndex(integratedOpt, 3), {
    integrated: true,
    area: {
      id: "area-rodo",
      name: "Rodoviária do Plano Piloto",
      modal: "bus-metro",
    },
  });

  const integratedShare = formatJourneyShareText(integratedOpt);
  assert.match(integratedShare, /tarifa integrada R\$ 5,50 \(economia de R\$ 5,50\)/);
  assert.match(integratedShare, /integração em Rodoviária do Plano Piloto/);

  // 2. Full Vai de Graça (Sunday/holiday)
  const vaiDeGracaOpt = makeOption({
    baseFare: 0,
    fareDetails: {
      currency: "BRL",
      payment: "mobilidade",
      estimated: true,
      fullFare: 5.5,
      savings: 5.5,
      freeBoardings: 1,
      integrated: false,
      transfers: [],
      bikeRentalExcluded: false,
    },
  });
  const freeSummary = summarizeJourneyFare(vaiDeGracaOpt);
  assert.equal(freeSummary.vaiDeGraca, true);
  assert.equal(freeSummary.formattedFare, "Grátis");
  assert.equal(freeSummary.formattedSavings, "R$ 5,50");
  assert.match(
    formatJourneyShareText(vaiDeGracaOpt),
    /Vai de Graça \(grátis, economia de R\$ 5,50\)/,
  );

  // 3. Partial Vai de Graça (crossing midnight: 1 paid + 1 free)
  const partialFreeOpt = makeOption({
    transfers: 1,
    baseFare: 5.5,
    fareDetails: {
      currency: "BRL",
      payment: "mobilidade",
      estimated: true,
      fullFare: 11,
      savings: 5.5,
      freeBoardings: 1,
      integrated: false,
      transfers: [{ integrated: false, area: null }],
      bikeRentalExcluded: false,
    },
  });
  const partialSummary = summarizeJourneyFare(partialFreeOpt);
  assert.equal(partialSummary.vaiDeGraca, true);
  assert.equal(partialSummary.formattedFare, "R$ 5,50");
  assert.match(
    formatJourneyShareText(partialFreeOpt),
    /tarifa R\$ 5,50 \(economia de R\$ 5,50, inclui Vai de Graça\)/,
  );

  // 4. Walk-only journey with baseFare 0 is NOT Vai de Graça
  const walkOnlyOpt = makeOption({
    baseFare: 0,
    transfers: 0,
    fareDetails: {
      currency: "BRL",
      payment: "mobilidade",
      estimated: true,
      fullFare: 0,
      savings: 0,
      freeBoardings: 0,
      integrated: false,
      transfers: [],
      bikeRentalExcluded: false,
    },
    legs: [
      makeLeg("walk", "2026-12-27T17:00:00.000Z", "2026-12-27T17:05:00.000Z", {
        distanceMeters: 350,
      }),
    ],
  });
  const walkOnlySummary = summarizeJourneyFare(walkOnlyOpt);
  assert.equal(walkOnlySummary.vaiDeGraca, false);
  assert.equal(walkOnlySummary.formattedFare, null);
});

test("temporal picker validation, presets, local datetime parsing, and metro notices work cleanly", () => {
  const now = Date.parse("2026-12-27T15:00:00.000Z");

  // Window validation
  assert.equal(isJourneyTimeWithinBackendWindow("now", null, now), true);
  assert.equal(isJourneyTimeWithinBackendWindow("depart", null, now), false);
  assert.equal(isJourneyTimeWithinBackendWindow("arrive", null, now), false);
  assert.equal(
    isJourneyTimeWithinBackendWindow(
      "depart",
      new Date(now - MIN_DEPARTURE_PAST_GRACE_MS).toISOString(),
      now,
    ),
    true,
  );
  assert.equal(
    isJourneyTimeWithinBackendWindow(
      "depart",
      new Date(now - MIN_DEPARTURE_PAST_GRACE_MS - 1000).toISOString(),
      now,
    ),
    false,
  );
  assert.equal(
    isJourneyTimeWithinBackendWindow(
      "arrive",
      new Date(now + MAX_DEPARTURE_FUTURE_MS).toISOString(),
      now,
    ),
    true,
  );
  assert.equal(
    isJourneyTimeWithinBackendWindow(
      "arrive",
      new Date(now + MAX_DEPARTURE_FUTURE_MS + 1000).toISOString(),
      now,
    ),
    false,
  );
  assert.equal(isJourneyTimeWithinBackendWindow("arrive", "not-a-date", now), false);

  // Metro schedule notice selection
  const inTwoMin = new Date(now + 120_000).toISOString();
  const inTenMin = new Date(now + METRO_REALTIME_HORIZON_MS + 420_000).toISOString();
  const tooFar = new Date(now + MAX_DEPARTURE_FUTURE_MS + 60_000).toISOString();

  assert.equal(getMetroScheduleNoticeKind("now", null, now, false), "none");
  assert.equal(getMetroScheduleNoticeKind("depart", inTwoMin, now, false), "none");
  assert.equal(
    getMetroScheduleNoticeKind("depart", inTenMin, now, false),
    "legacy-bus-only",
  );
  assert.equal(getMetroScheduleNoticeKind("depart", inTwoMin, now, true), "none");
  assert.equal(
    getMetroScheduleNoticeKind("depart", inTenMin, now, true),
    "estimated-metro",
  );
  assert.equal(
    getMetroScheduleNoticeKind("arrive", inTwoMin, now, true),
    "estimated-metro",
  );
  assert.equal(getMetroScheduleNoticeKind("arrive", tooFar, now, true), "none");

  // Local datetime parsing & formatting
  const parsed = parseLocalDateTimeValue("2026-12-27T18:45");
  assert.ok(parsed);
  assert.equal(toLocalDateTimeValue(parsed.getTime()), "2026-12-27T18:45");
  assert.equal(parseLocalDateTimeValue("2026-02-30T10:00"), null);
  assert.equal(parseLocalDateTimeValue("bad"), null);

  // Presets
  const plus15 = computeJourneyTimePresetMs("15m", now);
  const plus2h = computeJourneyTimePresetMs("2h", now);
  assert.equal(plus15 - now, 15 * 60_000);
  assert.equal(plus2h - now, 120 * 60_000);
  const tomorrow8 = new Date(computeJourneyTimePresetMs("tomorrow-8", now));
  assert.equal(tomorrow8.getHours(), 8);
  assert.equal(tomorrow8.getMinutes(), 0);
});

test("a próxima viagem de uma busca sem rota diz o dia quando não é hoje, no fuso de Brasília", () => {
  const now = Date.parse("2026-12-31T23:30:00-03:00");
  assert.equal(timeWithDay("2026-12-31T23:50:00-03:00", now), "às 23:50");
  assert.equal(timeWithDay("2027-01-01T04:27:00-03:00", now), "amanhã às 04:27");
  assert.equal(timeWithDay("2027-01-02T07:05:00Z", now), "02/01 às 04:05");
  assert.equal(timeWithDay("", now), "às --:--");
  assert.equal(clockWithDay("2026-12-31T23:50:00-03:00", now), "23:50");
  assert.equal(clockWithDay("2027-01-01T04:27:00-03:00", now), "amanhã às 04:27");
  assert.equal(clockWithDay("2026-12-30T23:58:00-03:00", now), "23:58", "uma viagem que passou da meia-noite");
});

test("depois que a primeira opção sai, as saídas posteriores são as de agora e não há anteriores", () => {
  const now = Date.parse("2026-12-28T10:46:00.000Z");
  const left = "2026-12-28T10:43:00.000Z";
  assert.deepEqual(pageFrom({ direction: "later", departureAt: left }, now), { direction: "later", departureAt: "2026-12-28T10:46:00.000Z" });
  assert.equal(pageFrom({ direction: "earlier", departureAt: left }, now), null);
  const ahead = { direction: "earlier", departureAt: "2026-12-28T10:50:00.000Z" } as const;
  assert.equal(pageFrom(ahead, now), ahead);
  assert.equal(pageFrom(null, now), null);
});

test("a busca que falha diz o motivo do servidor e não promete tentar sozinha", () => {
  const limited = new HttpError("Request failed with status 429", 429, { error: "Muitas consultas de rota em sequência. Aguarde um momento." });
  assert.equal(journeyErrorMessage(limited), "Muitas consultas de rota em sequência. Aguarde um momento.");
  assert.equal(journeyErrorMessage(new HttpError("Network error", 0, null)), "Sem conexão com o servidor. Confira sua internet.");
  assert.equal(journeyErrorMessage(new HttpError("Request timeout", 408, null)), "A busca demorou demais.");
  assert.equal(journeyErrorMessage(new HttpError("Request failed with status 502", 502, "<html>")), "Não foi possível calcular a viagem agora.");
});
