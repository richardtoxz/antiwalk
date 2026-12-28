import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import {
  positionQuality,
  positionAgeLabel,
  isUsableRouteCache,
  isUsableRouteDetails,
} from "../lib/transport/quality.ts";
import {
  METRO_STATIONS_MAP,
  getMetroStationsGeoJSON,
  getMetroTrainsGeoJSON,
  normalizeMetroRealtime,
  parseActiveTrains,
} from "../lib/transport/metro-data.ts";
import { parseBusRealtimeMessage } from "../lib/transport/realtime.ts";
import { getMetroTrainsByPlatform } from "../lib/transport/metro.ts";
import { localTime } from "../lib/transport/journeys.ts";
import { METRO_STATIONS } from "../lib/transport/metro-catalog.ts";
import { getNearbyPlaces, nearbyStations, walkingLabel } from "../lib/transport/nearby.ts";

const now = Date.parse("2026-10-01T13:00:00Z");
const vehicle = (age: number) => ({
  vehicleId: "1",
  lat: -15.8,
  lng: -47.8,
  observedAt: new Date(now - age).toISOString(),
});

test("a idade da posição não é rejuvenescida pelo recebimento da mensagem", () => {
  assert.equal(positionQuality(vehicle(119000), now), "fresh");
  assert.equal(
    positionQuality({ ...vehicle(180000), fetchedAt: new Date(now).toISOString() }, now),
    "stale"
  );
  assert.equal(positionQuality(vehicle(301000), now), "expired");
  assert.equal(positionQuality(vehicle(-120000), now), "unknown");
  assert.equal(positionQuality({ ...vehicle(0), observedAt: "invalid" }, now), "unknown");
  assert.match(positionAgeLabel(vehicle(-120000), now), /não confirmado/);
});

test("cache expirado ou corrompido não fornece um itinerário válido", () => {
  const data = { route: { routeId: 1 }, trips: [], directions: [] };
  assert.equal(isUsableRouteCache({ data, expiresAt: now + 1000 }, now), true);
  for (const entry of [
    null,
    { data, expiresAt: now },
    { data, expiresAt: Infinity },
    { data: {}, expiresAt: now + 1000 },
    { data: { route: { routeId: 1 }, trips: [] }, expiresAt: now + 1000 },
  ]) {
    assert.equal(isUsableRouteCache(entry, now), false);
  }
});

test("um sentido sem detalhes aparece, mas não fica guardado por dias", () => {
  const route = { route: { routeId: 1 }, trips: [] };
  const partial = { ...route, directions: [{ tripDetails: {} }, { tripDetails: null }] };
  assert.equal(isUsableRouteDetails(partial), true);
  assert.equal(isUsableRouteCache({ data: partial, expiresAt: now + 1000 }, now), false);
  assert.equal(isUsableRouteDetails({ ...route, directions: [{ tripDetails: null }] }), false);
});

test("o trem do metrô mostra para onde vai agora, não a viagem seguinte", () => {
  const route = (station: string, platform: string, service: string, next: string) => {
    const [train] = normalizeMetroRealtime([{ station, platform, lista: `3,${service},27,,,${next}` }]);
    return [train.linha, train.destino_final];
  };
  assert.deepEqual(route("GAL", "1", "C", "x"), ["Ceilândia", "Terminal Ceilândia"]);
  assert.deepEqual(route("CTL", "1", "R", "S"), ["Samambaia", "Terminal Samambaia"], "ainda voltando para a Central");
  assert.deepEqual(route("CTL", "1", "R", "x"), ["Comum", "Terminais"], "o operador ainda não disse para onde vai");
  assert.deepEqual(route("CLA", "2", "R", "S"), ["Ceilândia", "Central"]);
  assert.deepEqual(route("CLA", "4", "R", "C"), ["Samambaia", "Central"]);
  assert.deepEqual(route("SAM", "4", "R", "C"), ["Samambaia", "Central"]);
});

test("o mapa só mostra as estações abertas, porque as em construção não têm tela para abrir", () => {
  const codes = getMetroStationsGeoJSON().features.map((station) => station.properties?.code);
  assert.equal(codes.length, 27);
  assert.ok(!codes.includes("104") && !codes.includes("ONO"));
});

test("mensagens reais de plataformas do metrô são normalizadas antes de desenhar trens", () => {
  const raw = [
    {
      station: "CTL",
      platform: "1",
      lista: "2,C,99,,,C;4,S,100,,,S;invalid,C,5,,,C;,C,77,,,C;  ,S,78,,,S;3,C, 42 ,,,C",
      fetchedAt: new Date(now).toISOString(),
    },
    {
      station: "GAL",
      platform: "1",
      lista: "4,C,99,,,C",
      fetchedAt: new Date(now).toISOString(),
    },
    {
      station: "ARN",
      platform: "1",
      lista: "2,C,0,,,C",
      fetchedAt: 12345,
    },
    {
      station: "ARN",
      platform: "2",
      lista: "5,S,T-01,,,S",
      fetchedAt: new Date(now).toISOString(),
    },
    // Prototype keys must never resolve
    {
      station: "toString",
      platform: "1",
      lista: "1,C,55,,,C",
    },
    {
      station: "CTL",
      platform: "constructor",
      lista: "1,C,56,,,C",
    },
  ];

  // Arniqueiras platform 1 goes to Terminais and platform 2 goes to Central
  assert.deepEqual(METRO_STATIONS_MAP.ARN.platforms, {
    "1": "Sentido Terminais",
    "2": "Sentido Central",
  });

  const arrivals = normalizeMetroRealtime(raw);
  // 99 (CTL), 100 (CTL), 42 (CTL), 99 (GAL), 0 (ARN p1), T-01 (ARN p2) = 6 valid entries (empty minutes & prototype keys rejected)
  assert.equal(arrivals.length, 6);
  assert.equal(arrivals[0].destino_final, "Terminal Ceilândia");
  assert.equal(arrivals[1].destino_final, "Terminal Samambaia");
  assert.equal(arrivals[2].id_trem, "42");

  const arnP1 = arrivals.find((a) => a.station === "ARN" && a.platform === "1");
  const arnP2 = arrivals.find((a) => a.station === "ARN" && a.platform === "2");
  assert.equal(arnP1?.sentido, "Sentido Terminais");
  assert.equal(arnP1?.fetchedAt, undefined);
  assert.equal(arnP2?.sentido, "Sentido Central");

  const trains = parseActiveTrains(arrivals);
  assert.equal(trains.length, 5);
  assert.equal(trains.find((t) => t.id === "99")?.nextStationCode, "CTL");
  assert.ok(trains.every((t) => Number.isFinite(t.lat) && Number.isFinite(t.lng)));

  const geojson = getMetroTrainsGeoJSON(trains);
  assert.equal(geojson.features.find((f) => f.properties?.id === "0")?.id, 0);
  assert.equal(geojson.features.find((f) => f.properties?.id === "T-01")?.id, "T-01");
});

test("mensagens SSE de ônibus validam grupos e coordenadas finitas", () => {
  const parsed = parseBusRealtimeMessage({
    topic: "mobilibus:vehicles:42",
    data: {
      vehicles: [],
      trips: [
        null,
        "invalid-group",
        { tripId: 101, vehicles: "not-array" },
        {
          tripId: 202,
          vehicles: [
            { vehicleId: "A", lat: -15.8, lng: -47.9 },
            { vehicleId: "B", lat: Number.NaN, lng: -47.9 },
            { vehicleId: "C", lat: -15.8, lng: Number.POSITIVE_INFINITY },
          ],
        },
      ],
      timestamp: "2026-10-01T13:00:00.000Z",
    },
  });

  assert.ok(parsed && parsed.kind === "vehicles");
  assert.equal(parsed.routeId, 42);
  assert.deepEqual(Object.keys(parsed.trips), ["202"]);
  assert.equal(parsed.trips["202"].length, 1);
  assert.equal(parsed.trips["202"][0].vehicleId, "A");
  assert.equal(parsed.trips["202"][0].tripId, "202");
});

test("a estação aberta não pede os trens de novo a cada mensagem do socket", async (t) => {
  // The server repeats the trains to everybody each time somebody opens the app.
  t.mock.timers.enable({ apis: ["Date"], now });
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(new URL(url).pathname);
    return Response.json({ trens: [] });
  });
  for (let second = 0; second < 60; second += 3) {
    await getMetroTrainsByPlatform("CTL", "1");
    t.mock.timers.tick(3000);
  }
  assert.equal(asked.length, 5);
  await getMetroTrainsByPlatform("CTL", "2");
  assert.deepEqual(asked.slice(-2), ["/api/metro/trens/CTL/1", "/api/metro/trens/CTL/2"]);
});

test("helpers de horário e proximidade rejeitam entradas inválidas", async () => {
  assert.equal(localTime("not-a-date"), "--:--");
  assert.equal(localTime("2026-10-01T13:00:00Z"), "10:00");
  assert.equal(walkingLabel(30), "aqui perto");
  assert.equal(walkingLabel(240), "3 min a pé");
  assert.equal(walkingLabel(-10), "distância indisponível");
  assert.equal(walkingLabel(Number.NaN), "distância indisponível");
  await assert.rejects(() => getNearbyPlaces(Number.NaN, -47.9), RangeError);
  await assert.rejects(() => getNearbyPlaces(-15.8, Number.POSITIVE_INFINITY), RangeError);
});

test("o cache offline não intercepta conexões ao vivo ou módulos de desenvolvimento", async () => {
  const handlers = new Map();
  const source = await fs.readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  vm.runInNewContext(source, {
    URL,
    self: {
      location: { origin: "http://localhost:3001" },
      addEventListener: (type: string, fn: (event: unknown) => void) =>
        handlers.set(type, fn),
    },
  });
  for (const url of [
    "http://localhost:3000/api/monitor/sse/1",
    "http://localhost:3001/api/monitor/sse/1",
    "https://tiles.openfreemap.org/tile/1",
    "http://localhost:3001/@vite/client",
    "http://localhost:3001/?_rsc=1",
  ]) {
    let intercepted = false;
    handlers.get("fetch")({
      request: { method: "GET", url, mode: "cors" },
      respondWith: () => {
        intercepted = true;
      },
    });
    assert.equal(intercepted, false, url);
  }
});

test("nearbyStations finds the open metro stations by distance, even beside a bus terminal", () => {
  assert.deepEqual(nearbyStations(-15.7942, -47.8822, 700).map((station) => station.stationCode), ["CTL"]);
  const [first, second] = nearbyStations(-15.7995, -47.8859, 2000);
  assert.deepEqual([first.stationCode, first.distanceMeters, second.stationCode], ["GAL", 0, "CTL"]);
  const closed = METRO_STATIONS.filter((station) => Object.keys(station.platforms).length === 0);
  for (const station of closed) {
    assert.ok(!nearbyStations(station.latitude, station.longitude, 100).some(({ stationCode }) => stationCode === station.code));
  }
  assert.deepEqual(nearbyStations(-15.98, -47.98, 700), []);
});
