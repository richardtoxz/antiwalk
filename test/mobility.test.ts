import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBikeLanePopup,
  buildBikeRackPopup,
  buildBikeStationPopup,
  buildSbaPopup,
  buildTerminalPopup,
  createBikeRacksGeoJSON,
  createBikeStationsGeoJSON,
  createIntegrationAreasGeoJSON,
  createSbaPointsGeoJSON,
  createTerminalsGeoJSON,
} from "../lib/map/mobility-layers.ts";
import {
  normalizeAllMetroTrainsHttp,
  parseActiveTrains,
} from "../lib/transport/metro-data.ts";
import {
  getBikeLanes,
  getBikeStations,
  getJourneyNetworkStatus,
  getPublicPois,
  getTransitTerminals,
  type BikeRack,
  type BikeStation,
  type IntegrationArea,
  type SbaPoint,
  type TransitTerminal,
} from "../lib/transport/mobility.ts";
import { getNearbyPlaces } from "../lib/transport/nearby.ts";

function makeBikeStation(overrides: Partial<BikeStation> = {}): BikeStation {
  return {
    stationId: "10",
    id: "bike:10",
    kind: "bike",
    name: "Estação Rodoviária",
    shortName: "10",
    address: "Plataforma Superior",
    lat: -15.7934,
    lng: -47.8822,
    capacity: 15,
    isChargingStation: true,
    rentalMethods: ["KEY", "CREDITCARD"],
    bikesAvailable: 6,
    electricBikesAvailable: 2,
    mechanicalBikesAvailable: 4,
    docksAvailable: 9,
    isInstalled: true,
    isRenting: true,
    isReturning: true,
    lastReported: "2026-10-01T13:00:00.000Z",
    ...overrides,
  };
}

test("createBikeStationsGeoJSON computes availabilityState and rejects invalid coordinates", () => {
  const stations: BikeStation[] = [
    makeBikeStation({ id: "bike:good", bikesAvailable: 5, lat: -15.7934, lng: -47.8822 }),
    makeBikeStation({ id: "bike:low", bikesAvailable: 2, lat: -15.795, lng: -47.885 }),
    makeBikeStation({ id: "bike:empty", bikesAvailable: 0, lat: -15.796, lng: -47.886 }),
    makeBikeStation({
      id: "bike:inactive-renting",
      bikesAvailable: 7,
      isRenting: false,
      lat: -15.797,
      lng: -47.887,
    }),
    makeBikeStation({
      id: "bike:inactive-installed",
      bikesAvailable: 7,
      isInstalled: false,
      lat: -15.798,
      lng: -47.888,
    }),
    // Invalid coordinates that must be dropped:
    makeBikeStation({ id: "bike:null-island", lat: 0, lng: 0 }),
    makeBikeStation({ id: "bike:nan", lat: Number.NaN, lng: -47.88 }),
    makeBikeStation({ id: "bike:oob", lat: -95, lng: -47.88 }),
  ];

  const geojson = createBikeStationsGeoJSON(stations);
  assert.equal(geojson.features.length, 5);
  assert.deepEqual(geojson.features[0].geometry.coordinates, [-47.8822, -15.7934]);
  assert.deepEqual(
    geojson.features.map((f) => [f.properties?.id, f.properties?.availabilityState]),
    [
      ["bike:good", "good"],
      ["bike:low", "low"],
      ["bike:empty", "empty"],
      ["bike:inactive-renting", "inactive"],
      ["bike:inactive-installed", "inactive"],
    ],
  );
});

test("createBikeRacksGeoJSON, createSbaPointsGeoJSON, and createTerminalsGeoJSON filter invalid coordinates", () => {
  const racks: BikeRack[] = [
    { id: "rack:1", kind: "rack", sequencial: 1, code: "BC-01", name: "Parque da Cidade", lat: -15.801, lng: -47.905 },
    { id: "rack:bad1", kind: "rack", sequencial: 2, code: null, name: "Null Island", lat: 0, lng: 0 },
    { id: "rack:bad2", kind: "rack", sequencial: 3, code: null, name: "NaN", lat: Number.NaN, lng: -47.9 },
  ];
  const racksGeo = createBikeRacksGeoJSON(racks);
  assert.equal(racksGeo.features.length, 1);
  assert.deepEqual(racksGeo.features[0].geometry.coordinates, [-47.905, -15.801]);
  assert.equal(racksGeo.features[0].properties?.code, "BC-01");

  const sba: SbaPoint[] = [
    { id: "sba:1", kind: "sba", sequencial: 1, name: "Posto Rodoviária", sellsCard: true, issuesCard: true, lat: -15.793, lng: -47.882 },
    { id: "sba:bad", kind: "sba", sequencial: 2, name: "Inválido", sellsCard: true, issuesCard: false, lat: 0, lng: 0 },
    { id: "sba:oob", kind: "sba", sequencial: 3, name: "Fora", sellsCard: false, issuesCard: true, lat: -15.8, lng: 185 },
  ];
  const sbaGeo = createSbaPointsGeoJSON(sba);
  assert.equal(sbaGeo.features.length, 1);
  assert.equal(sbaGeo.features[0].properties?.issuesCard, true);
  assert.equal(sbaGeo.features[0].properties?.sellsCard, true);

  const terminals: TransitTerminal[] = [
    { id: "term:1", kind: "terminal", sequencial: 1, code: "BRT-SUL", stationType: "B", typeLabel: "BRT", name: "Terminal Gama", lat: -16.017, lng: -48.064 },
    { id: "term:bad", kind: "terminal", sequencial: 2, code: null, stationType: "R", typeLabel: "Rodoviário", name: "Bad", lat: 0, lng: 0 },
    { id: "term:inf", kind: "terminal", sequencial: 3, code: null, stationType: "R", typeLabel: "Rodoviário", name: "Inf", lat: -15.8, lng: Number.POSITIVE_INFINITY },
  ];
  const terminalsGeo = createTerminalsGeoJSON(terminals);
  assert.equal(terminalsGeo.features.length, 1);
  assert.deepEqual(terminalsGeo.features[0].geometry.coordinates, [-48.064, -16.017]);
  assert.equal(terminalsGeo.features[0].properties?.stationType, "B");
});

test("createIntegrationAreasGeoJSON validates Polygon and MultiPolygon coordinates and rejects (0,0)", () => {
  const validRing: [number, number][] = [
    [-47.9, -15.8],
    [-47.89, -15.8],
    [-47.89, -15.79],
    [-47.9, -15.8],
  ];
  const nullIslandRing: [number, number][] = [
    [0, 0],
    [-47.89, -15.8],
    [-47.89, -15.79],
    [0, 0],
  ];

  const areas: IntegrationArea[] = [
    {
      id: "area:1",
      kind: "integration_area",
      sequencial: 1,
      modal: "Ônibus + Metrô",
      name: "Integração Asa Sul",
      lat: -15.837,
      lng: -47.932,
      geometry: { type: "Polygon", coordinates: [validRing] },
    },
    {
      id: "area:multi",
      kind: "integration_area",
      sequencial: 2,
      modal: "BRT",
      name: "Integração Sul",
      lat: -15.9,
      lng: -48.0,
      geometry: {
        type: "MultiPolygon",
        coordinates: [[nullIslandRing], [validRing]],
      },
    },
    {
      id: "area:bad-center",
      kind: "integration_area",
      sequencial: 3,
      modal: null,
      name: "Centro Null Island",
      lat: 0,
      lng: 0,
      geometry: { type: "Polygon", coordinates: [validRing] },
    },
    {
      id: "area:bad-ring",
      kind: "integration_area",
      sequencial: 4,
      modal: null,
      name: "Anel inválido",
      lat: -15.8,
      lng: -47.9,
      geometry: { type: "Polygon", coordinates: [nullIslandRing] },
    },
    {
      id: "area:degenerate",
      kind: "integration_area",
      sequencial: 5,
      modal: null,
      name: "Degenerado",
      lat: -15.8,
      lng: -47.9,
      geometry: {
        type: "Polygon",
        coordinates: [[[-47.9, -15.8], [-47.89, -15.8]]],
      },
    },
  ];

  const geojson = createIntegrationAreasGeoJSON(areas);
  assert.equal(geojson.features.length, 2);
  assert.deepEqual(
    geojson.features.map((f) => f.properties?.id),
    ["area:1", "area:multi"],
  );
  // MultiPolygon should retain only the valid sub-polygon
  const multi = geojson.features[1].geometry;
  assert.equal(multi.type, "MultiPolygon");
  assert.equal(multi.coordinates.length, 1);
});

test("mobility popup builders escape XSS payloads and render domain fields", () => {
  const xss = '<script>alert("xss")</script><img src=x onerror=1>';

  const bikeHtml = buildBikeStationPopup({
    name: `Estação ${xss}`,
    address: `Rua ${xss}`,
    bikesAvailable: 5,
    electricBikesAvailable: 2,
    mechanicalBikesAvailable: 3,
    docksAvailable: 8,
    capacity: 13,
    isInstalled: true,
    isRenting: true,
    isChargingStation: true,
    availabilityState: "good",
  });
  assert.ok(!bikeHtml.includes("<script"));
  assert.ok(!bikeHtml.includes("<img"));
  assert.ok(bikeHtml.includes("&lt;script&gt;"));
  assert.ok(bikeHtml.includes("Elétricas"));
  assert.ok(bikeHtml.includes("Vagas livres"));
  assert.ok(bikeHtml.includes("8 / 13"));

  const sbaHtml = buildSbaPopup({
    name: `Posto ${xss}`,
    issuesCard: true,
    sellsCard: true,
  });
  assert.ok(!sbaHtml.includes("<script"));
  assert.ok(!sbaHtml.includes("<img"));
  assert.ok(sbaHtml.includes("Emite Cartão Mobilidade"));
  assert.ok(sbaHtml.includes("Recarga / Venda"));

  const terminalHtml = buildTerminalPopup({
    name: `Terminal ${xss}`,
    stationType: "B",
    typeLabel: xss,
    code: xss,
  });
  assert.ok(!terminalHtml.includes("<script"));
  assert.ok(!terminalHtml.includes("<img"));
  assert.ok(terminalHtml.includes("BRT"));

  const rackHtml = buildBikeRackPopup({
    name: `Bicicletário ${xss}`,
    code: xss,
  });
  assert.ok(!rackHtml.includes("<script"));
  assert.ok(!rackHtml.includes("<img"));
  assert.ok(rackHtml.includes("Bicicletário"));

  const laneHtml = buildBikeLanePopup({
    name: `Ciclovia ${xss}`,
    typology: `Ciclofaixa ${xss}`,
    roadType: `Via ${xss}`,
    region: `Plano Piloto ${xss}`,
    lengthKm: 3.45,
  });
  assert.ok(!laneHtml.includes("<script"));
  assert.ok(!laneHtml.includes("<img"));
  assert.ok(laneHtml.includes("3,45 km"));
  assert.ok(laneHtml.includes("Tipologia"));
  assert.ok(laneHtml.includes("Plano Piloto"));
});

test("normalizeAllMetroTrainsHttp converts /api/metro/trens/all payload and filters invalid entries", () => {
  const fallbackIso = "2026-10-01T13:00:10.000Z";
  const payload = {
    CTL: {
      platform_1: {
        estacao: "CTL",
        plataforma: "1",
        updatedAt: "2026-10-01T13:00:00.000Z",
        trens: [
          {
            id_trem: "101",
            chegada_em_minutos: 2,
            linha: "Ceilândia",
            sentido: "Sentido Terminais",
            destino_final: "Terminal Ceilândia",
          },
          {
            id_trem: " 102 ",
            chegada_em_minutos: 0,
            linha: "Samambaia",
            sentido: "Sentido Terminais",
            destino_final: "Terminal Samambaia",
          },
          {
            id_trem: "",
            chegada_em_minutos: 3,
            linha: "Ceilândia",
            sentido: "Sentido Terminais",
            destino_final: "Terminal Ceilândia",
          },
          {
            id_trem: "103",
            chegada_em_minutos: -2,
            linha: "Ceilândia",
            sentido: "Sentido Terminais",
            destino_final: "Terminal Ceilândia",
          },
          {
            id_trem: "104",
            chegada_em_minutos: Number.NaN,
            linha: "Ceilândia",
            sentido: "Sentido Terminais",
            destino_final: "Terminal Ceilândia",
          },
        ],
      },
      platform_99: {
        estacao: "CTL",
        plataforma: "99",
        trens: [{ id_trem: "bad-platform", chegada_em_minutos: 1 }],
      },
    },
    ARN: {
      platform_2: {
        // No updatedAt/fetchedAt -> uses fallbackFetchedAt and derives direction/line from catalog/raw
        trens: [
          {
            id_trem: 55,
            chegada_em_minutos: 4,
            raw: { servico: "S", direcao: "S" },
          },
        ],
      },
    },
    GAL: {
      platform_1: {
        fetchedAt: "2026-10-01T13:00:02.000Z",
        trens: [
          {
            id_trem: "101",
            chegada_em_minutos: 5,
            linha: "Ceilândia",
            sentido: "Sentido Terminais",
            destino_final: "Terminal Ceilândia",
          },
        ],
      },
    },
    toString: {
      platform_1: {
        trens: [{ id_trem: "proto", chegada_em_minutos: 1 }],
      },
    },
    UNKNOWN: {
      platform_1: {
        trens: [{ id_trem: "unknown", chegada_em_minutos: 1 }],
      },
    },
  };

  assert.deepEqual(normalizeAllMetroTrainsHttp(null), []);
  assert.deepEqual(normalizeAllMetroTrainsHttp([]), []);

  const arrivals = normalizeAllMetroTrainsHttp(payload, fallbackIso);
  assert.equal(arrivals.length, 4);

  const ctl101 = arrivals.find((a) => a.station === "CTL" && a.id_trem === "101");
  assert.ok(ctl101);
  assert.equal(ctl101.platform, "1");
  assert.equal(ctl101.fetchedAt, "2026-10-01T13:00:00.000Z");

  const arn55 = arrivals.find((a) => a.station === "ARN" && a.id_trem === "55");
  assert.ok(arn55);
  assert.equal(arn55.platform, "2");
  assert.equal(arn55.sentido, "Sentido Central");
  assert.equal(arn55.linha, "Samambaia");
  assert.equal(arn55.destino_final, "Central");
  assert.equal(arn55.fetchedAt, fallbackIso);

  // Feeds cleanly into parseActiveTrains for map rendering (deduplicating train 101 by closest arrival)
  const activeTrains = parseActiveTrains(arrivals);
  assert.equal(activeTrains.length, 3);
  assert.equal(activeTrains.find((t) => t.id === "101")?.nextStationCode, "CTL");
  assert.ok(activeTrains.every((t) => Number.isFinite(t.lat) && Number.isFinite(t.lng)));
});

test("getNearbyPlaces builds kinds/radius/limit query parameters and rejects non-finite coordinates", async () => {
  const requestedUrls: string[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request) => {
    requestedUrls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    return new Response(
      JSON.stringify({
        places: [],
        providers: { bus: "mobilibus", bikes: "gbfs" },
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  }) as typeof fetch;

  try {
    // Reject non-finite coordinates before calling fetch
    await assert.rejects(() => getNearbyPlaces(Number.NaN, -47.88), RangeError);
    await assert.rejects(() => getNearbyPlaces(-15.79, Number.POSITIVE_INFINITY), RangeError);
    assert.equal(requestedUrls.length, 0);

    // Default kinds (bus,metro)
    await getNearbyPlaces(-15.7942, -47.8822);
    const defaultUrl = new URL(requestedUrls[0]);
    assert.equal(defaultUrl.pathname, "/places/nearby");
    assert.equal(defaultUrl.searchParams.get("kinds"), "bus,metro");
    assert.equal(defaultUrl.searchParams.get("radius"), "700");
    assert.equal(defaultUrl.searchParams.get("limit"), "8");

    // Backward-compatible AbortSignal as 3rd argument
    const controller = new AbortController();
    await getNearbyPlaces(-15.7942, -47.8822, controller.signal);
    const compatUrl = new URL(requestedUrls[1]);
    assert.equal(compatUrl.searchParams.get("kinds"), "bus,metro");

    // Explicit kinds + deduplication + custom radius & limit
    const res = await getNearbyPlaces(-15.7942, -47.8822, {
      kinds: ["bike", "rack", "sba", "bike"],
      radius: 1500,
      limit: 12,
    });
    const customUrl = new URL(requestedUrls[2]);
    assert.equal(customUrl.searchParams.get("kinds"), "bike,rack,sba");
    assert.equal(customUrl.searchParams.get("radius"), "1500");
    assert.equal(customUrl.searchParams.get("limit"), "12");
    assert.equal(res.providers?.bikes, "gbfs");

    // Empty kinds falls back safely to bus,metro
    await getNearbyPlaces(-15.7942, -47.8822, { kinds: [] });
    const emptyKindsUrl = new URL(requestedUrls[3]);
    assert.equal(emptyKindsUrl.searchParams.get("kinds"), "bus,metro");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("mobility HTTP clients construct exact backend query params and validate coordinates/bbox", async () => {
  const requestedUrls: string[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        provider: "test",
        updatedAt: null,
        total: 0,
        stations: [],
        features: [],
        terminals: [],
        pois: [],
        state: "ready",
        indexed: 410,
        failed: 0,
        stale: false,
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  }) as typeof fetch;

  try {
    await getBikeStations({ availableOnly: true, electricOnly: true, docksOnly: true });
    const bikeUrl = new URL(requestedUrls[0]);
    assert.equal(bikeUrl.pathname, "/bikes/stations");
    assert.equal(bikeUrl.searchParams.get("availableOnly"), "1");
    assert.equal(bikeUrl.searchParams.get("electricOnly"), "1");
    assert.equal(bikeUrl.searchParams.get("docksOnly"), "1");

    await assert.rejects(
      () => getBikeStations({ lat: Number.NaN, lng: -47.88 }),
      RangeError,
    );
    await assert.rejects(
      () => getBikeLanes([-48, Number.NaN, -47, -15]),
      RangeError,
    );

    await getBikeLanes([-48.1, -15.9, -47.8, -15.7]);
    const lanesUrl = new URL(requestedUrls[1]);
    assert.equal(lanesUrl.pathname, "/bikes/lanes");
    assert.equal(
      lanesUrl.searchParams.get("bbox"),
      "-48.10000,-15.90000,-47.80000,-15.70000",
    );

    await getTransitTerminals({ includeMetro: false, lat: -15.8, lng: -47.9, radius: 2000 });
    const terminalsUrl = new URL(requestedUrls[2]);
    assert.equal(terminalsUrl.pathname, "/transit/terminals");
    assert.equal(terminalsUrl.searchParams.get("includeMetro"), "0");
    assert.equal(terminalsUrl.searchParams.get("radius"), "2000");

    await getPublicPois({ category: "health", lat: -15.8, lng: -47.9, limit: 5 });
    const poisUrl = new URL(requestedUrls[3]);
    assert.equal(poisUrl.pathname, "/places/pois");
    assert.equal(poisUrl.searchParams.get("category"), "health");
    assert.equal(poisUrl.searchParams.get("limit"), "5");

    const status = await getJourneyNetworkStatus();
    const statusUrl = new URL(requestedUrls[4]);
    assert.equal(statusUrl.pathname, "/journeys/status");
    assert.equal(status.indexed, 410);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
