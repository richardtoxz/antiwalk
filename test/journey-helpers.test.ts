import test from "node:test";
import assert from "node:assert/strict";
import type {
  JourneyLeg,
  JourneyOption,
  Place,
} from "../lib/transport/journeys.ts";
import {
  METRO_CEILANDIA_COLOR,
  METRO_COMMON_COLOR,
  METRO_SAMAMBAIA_COLOR,
  computeJourneyBadges,
  computeLegProportions,
  formatDurationMinutes,
  formatFareBRL,
  formatTransferCount,
  getLegStopsCount,
  sortJourneyOptions,
} from "../app/components/journey/journey-metrics.ts";

function place(name: string, overrides: Partial<Place> = {}): Place {
  return {
    name,
    lat: -15.7942,
    lng: -47.8822,
    ...overrides,
  };
}

function leg(
  mode: JourneyLeg["mode"],
  departureIso: string,
  arrivalIso: string,
  overrides: Partial<JourneyLeg> = {},
): JourneyLeg {
  return {
    mode,
    from: place("Origem"),
    to: place("Destino"),
    departureAt: departureIso,
    arrivalAt: arrivalIso,
    source: "scheduled",
    path: [],
    ...overrides,
  };
}

function option(
  id: string,
  overrides: Partial<JourneyOption> = {},
): JourneyOption {
  return {
    id,
    durationMinutes: 30,
    arrivalAt: "2026-11-16T12:30:00.000Z",
    transfers: 0,
    walkMeters: 300,
    baseFare: 5.5,
    tightConnection: false,
    legs: [
      leg("walk", "2026-11-16T12:00:00.000Z", "2026-11-16T12:04:00.000Z", {
        distanceMeters: 300,
      }),
      leg("bus", "2026-11-16T12:04:00.000Z", "2026-11-16T12:30:00.000Z", {
        line: "0.110",
      }),
    ],
    ...overrides,
  };
}

test("computeJourneyBadges awards Mais rápida, Direto, and Menos caminhada accurately", () => {
  const options = [
    option("fast-transfer", {
      durationMinutes: 22,
      transfers: 1,
      walkMeters: 520,
    }),
    option("direct-walk", {
      durationMinutes: 28,
      transfers: 0,
      walkMeters: 180,
    }),
    option("slow-heavy", {
      durationMinutes: 35,
      transfers: 2,
      walkMeters: 640,
    }),
  ];

  const badges = computeJourneyBadges(options);

  assert.deepEqual(
    badges["fast-transfer"].map((b) => b.label),
    ["Mais rápida"],
  );
  assert.deepEqual(
    badges["direct-walk"].map((b) => b.label),
    ["Direto", "Menos caminhada"],
  );
  assert.deepEqual(badges["slow-heavy"], []);
});

test("computeJourneyBadges falls back to Menos trocas when no option is direct and skips Menos caminhada on ties", () => {
  const options = [
    option("opt-a", {
      durationMinutes: 25,
      transfers: 2,
      walkMeters: 400,
    }),
    option("opt-b", {
      durationMinutes: 29,
      transfers: 1,
      walkMeters: 400,
    }),
  ];

  const badges = computeJourneyBadges(options);
  assert.deepEqual(
    badges["opt-a"].map((b) => b.label),
    ["Mais rápida"],
  );
  assert.deepEqual(
    badges["opt-b"].map((b) => b.label),
    ["Menos trocas"],
  );

  // Single option never gets redundant "Menos caminhada"
  const single = computeJourneyBadges([
    option("solo", { durationMinutes: 20, transfers: 0, walkMeters: 250 }),
  ]);
  assert.deepEqual(
    single.solo.map((b) => b.label),
    ["Mais rápida", "Direto"],
  );
  assert.deepEqual(computeJourneyBadges([]), {});
});

test("computeLegProportions always sums to 100% and enforces a readable minimum width per segment", () => {
  // Extreme skew: 1 min walk + 58 min bus + 1 min walk
  const skewed = option("skewed", {
    durationMinutes: 60,
    legs: [
      leg("walk", "2026-11-16T12:00:00.000Z", "2026-11-16T12:01:00.000Z", {
        distanceMeters: 80,
      }),
      leg("bus", "2026-11-16T12:01:00.000Z", "2026-11-16T12:59:00.000Z", {
        line: "0.110",
      }),
      leg("walk", "2026-11-16T12:59:00.000Z", "2026-11-16T13:00:00.000Z", {
        distanceMeters: 80,
      }),
    ],
  });

  const skewedBars = computeLegProportions(skewed);
  assert.equal(skewedBars.length, 3);
  assert.equal(
    skewedBars.reduce((sum, item) => sum + item.percent, 0),
    100,
  );
  assert.ok(skewedBars[0].percent >= 10);
  assert.ok(skewedBars[2].percent >= 10);
  assert.ok(skewedBars[1].percent > skewedBars[0].percent);

  // Single leg -> 100%
  const oneLeg = computeLegProportions(
    option("one", {
      legs: [
        leg("bus", "2026-11-16T12:00:00.000Z", "2026-11-16T12:20:00.000Z", {
          line: "100",
        }),
      ],
    }),
  );
  assert.equal(oneLeg.length, 1);
  assert.equal(oneLeg[0].percent, 100);

  // Many legs (12 legs -> floor(100/12)=8% minimum each, still exact sum 100)
  const manyLegs = Array.from({ length: 12 }, (_, idx) =>
    leg(
      idx % 2 === 0 ? "walk" : "bus",
      `2026-11-16T12:${String(idx * 2).padStart(2, "0")}:00.000Z`,
      `2026-11-16T12:${String(idx * 2 + 2).padStart(2, "0")}:00.000Z`,
      { line: idx % 2 === 1 ? `L${idx}` : undefined },
    ),
  );
  const manyBars = computeLegProportions(option("many", { legs: manyLegs }));
  assert.equal(manyBars.length, 12);
  assert.equal(
    manyBars.reduce((sum, item) => sum + item.percent, 0),
    100,
  );
  assert.ok(manyBars.every((seg) => seg.percent >= 8));

  // Empty legs
  assert.deepEqual(computeLegProportions(option("empty", { legs: [] })), []);
});

test("computeLegProportions resolves Metrô-DF branch colors and exact station stop counts", () => {
  const metroCeilandia = leg(
    "metro",
    "2026-11-16T12:00:00.000Z",
    "2026-11-16T12:25:00.000Z",
    {
      from: place("Estação Central", { kind: "metro", stationCode: "CTL" }),
      to: place("Estação Ceilândia Norte", {
        kind: "metro",
        stationCode: "CEN",
      }),
    },
  );
  const metroSamambaia = leg(
    "metro",
    "2026-11-16T12:00:00.000Z",
    "2026-11-16T12:20:00.000Z",
    {
      from: place("Estação Central", { kind: "metro", stationCode: "CTL" }),
      to: place("Estação Terminal Samambaia", {
        kind: "metro",
        stationCode: "SAM",
      }),
    },
  );
  const metroCommon = leg(
    "metro",
    "2026-11-16T12:00:00.000Z",
    "2026-11-16T12:08:00.000Z",
    {
      from: place("Estação Central", { kind: "metro", stationCode: "CTL" }),
      to: place("Estação 108 Sul", { kind: "metro", stationCode: "108" }),
    },
  );

  const bars = computeLegProportions(
    option("metros", {
      legs: [metroCeilandia, metroSamambaia, metroCommon],
    }),
  );

  assert.equal(bars[0].color, METRO_CEILANDIA_COLOR);
  assert.equal(bars[0].metroBranch, "ceilandia");
  assert.equal(bars[1].color, METRO_SAMAMBAIA_COLOR);
  assert.equal(bars[1].metroBranch, "samambaia");
  assert.equal(bars[2].color, METRO_COMMON_COLOR);
  assert.equal(bars[2].metroBranch, "common");

  // CTL -> GAL -> 102 -> 106 -> 108 = 4 active stations (104 is inactive)
  assert.equal(getLegStopsCount(metroCommon), 4);
  assert.equal(bars[2].stopsCount, 4);
  assert.ok((bars[0].stopsCount ?? 0) > 10);
});

test("sortJourneyOptions orders accurately by recommended, fastest, least-walk, and fewest-transfers without mutating input", () => {
  const input = [
    option("heavy-fast", {
      durationMinutes: 24,
      transfers: 2,
      walkMeters: 900,
      tightConnection: true,
    }),
    option("balanced-direct", {
      durationMinutes: 26,
      transfers: 0,
      walkMeters: 250,
      tightConnection: false,
    }),
    option("low-walk", {
      durationMinutes: 32,
      transfers: 1,
      walkMeters: 120,
      tightConnection: false,
    }),
  ];
  const originalOrder = input.map((item) => item.id);

  assert.deepEqual(
    sortJourneyOptions(input, "recommended").map((item) => item.id),
    ["balanced-direct", "low-walk", "heavy-fast"],
  );
  assert.deepEqual(
    sortJourneyOptions(input, "fastest").map((item) => item.id),
    ["heavy-fast", "balanced-direct", "low-walk"],
  );
  assert.deepEqual(
    sortJourneyOptions(input, "least-walk").map((item) => item.id),
    ["low-walk", "balanced-direct", "heavy-fast"],
  );
  assert.deepEqual(
    sortJourneyOptions(input, "fewest-transfers").map((item) => item.id),
    ["balanced-direct", "low-walk", "heavy-fast"],
  );

  // Input array must remain untouched
  assert.deepEqual(
    input.map((item) => item.id),
    originalOrder,
  );
});

test("formatting helpers produce clean Portuguese labels", () => {
  assert.equal(formatDurationMinutes(42), "42 min");
  assert.equal(formatDurationMinutes(60), "1 h");
  assert.equal(formatDurationMinutes(75), "1 h 15 min");
  assert.equal(formatTransferCount(0), "Sem trocas");
  assert.equal(formatTransferCount(1), "1 troca");
  assert.equal(formatTransferCount(2), "2 trocas");
  assert.equal(formatFareBRL(5.5), "R$ 5,50");
  assert.equal(formatFareBRL(null), null);
});

test("os minutos de cada trecho batem com os horários mostrados ao lado", () => {
  const ride = (departure: string, arrival: string) =>
    computeLegProportions(option("r", { legs: [leg("bus", `2026-12-28T${departure}.000Z`, `2026-12-28T${arrival}.000Z`)] }))[0].durationMinutes;
  assert.equal(ride("10:44:00", "10:45:36"), 1, "das 07:44 às 07:45");
  assert.equal(ride("10:44:50", "10:46:10"), 2, "das 07:44 às 07:46");
  assert.equal(ride("10:44:05", "10:44:50"), 1, "nunca zero");
});

test("três veículos com duas conexões de 3 minutos não passam na frente de um ônibus direto", () => {
  // From Ceilândia Centro to UnB on 28/12/2026, as the server answered.
  const ride = (tightConnection: boolean) => leg("bus", "2026-12-28T10:48:00.000Z", "2026-12-28T11:21:00.000Z", { tightConnection });
  const options = [
    option("trocas", { durationMinutes: 57, transfers: 2, walkMeters: 12, tightConnection: true, legs: [ride(false), ride(true), ride(true)] }),
    option("direto", { durationMinutes: 74, transfers: 0, walkMeters: 146, legs: [ride(false)] }),
  ];
  assert.deepEqual(sortJourneyOptions(options, "recommended").map(({ id }) => id), ["direto", "trocas"]);
  const single = option("uma", { durationMinutes: 57, transfers: 1, walkMeters: 12, tightConnection: true, legs: [ride(false), ride(true)] });
  assert.equal(sortJourneyOptions([options[1], single], "recommended")[0].id, "uma", "uma só ainda vale 17 minutos");
});
