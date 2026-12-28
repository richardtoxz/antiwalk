import assert from "node:assert/strict";
import test from "node:test";
import {
  METRO_ENTRANCES_MIN_ZOOM,
  createMetroEntrancesFeatureCollection,
  metroEntrancePopup,
} from "../lib/map/features.ts";
import {
  entranceDisplayName,
  findNearestEntrance,
  formatEntranceDistance,
  normalizeMetroStation,
  normalizeMetroStationsResponse,
  parseInfrastructureSource,
  parseStationEntrances,
  parseStationServices,
  summarizeStationEntrances,
  wheelchairAccessLabel,
} from "../lib/transport/infrastructure.ts";
import type { MetroStationEntrance } from "../lib/transport/types.ts";

const OSM_SOURCE = {
  provider: "OpenStreetMap",
  attribution: "© OpenStreetMap contributors",
  url: "https://www.openstreetmap.org/copyright",
  license: "https://opendatacommons.org/licenses/odbl/1-0/",
  updatedAt: "2026-12-27T11:46:35Z",
};

test("parseInfrastructureSource validates attribution and rejects unsafe URLs", () => {
  const valid = parseInfrastructureSource(OSM_SOURCE);
  assert.equal(valid?.attribution, "© OpenStreetMap contributors");
  assert.equal(valid?.url, "https://www.openstreetmap.org/copyright");
  assert.equal(valid?.updatedAt, "2026-12-27T11:46:35Z");

  assert.equal(parseInfrastructureSource(null), null);
  assert.equal(
    parseInfrastructureSource({
      attribution: "OSM",
      url: "javascript:alert(1)",
    }),
    null,
  );
  assert.equal(
    parseInfrastructureSource({ attribution: "  ", url: "https://osm.org" }),
    null,
  );
});

test("parseStationEntrances and parseStationServices validate and deduplicate payloads", () => {
  const entrances = parseStationEntrances([
    { osmNodeId: 10, lat: -15.7936, lng: -47.8834, name: "Entrada Norte", wheelchair: "yes" },
    { osmNodeId: 10, lat: -15.7936, lng: -47.8834, name: "Duplicada", wheelchair: "no" },
    { osmNodeId: 11, lat: -15.794, lng: -47.884, name: "   ", wheelchair: "unknown" },
    { osmNodeId: 12, lat: 0, lng: 0, name: "Null Island", wheelchair: "yes" },
    { osmNodeId: -5, lat: -15.8, lng: -47.9, name: "Negativo", wheelchair: "yes" },
    { osmNodeId: 13, lat: Number.NaN, lng: -47.9, name: "NaN", wheelchair: "limited" },
    { osmNodeId: 14, lat: -15.805, lng: -47.89, name: null, wheelchair: "limited" },
  ]);

  assert.deepEqual(entrances, [
    { osmNodeId: 10, lat: -15.7936, lng: -47.8834, name: "Entrada Norte", wheelchair: "yes" },
    { osmNodeId: 11, lat: -15.794, lng: -47.884, name: null, wheelchair: null },
    { osmNodeId: 14, lat: -15.805, lng: -47.89, name: null, wheelchair: "limited" },
  ]);

  assert.deepEqual(
    parseStationServices(["Elevador", "  ", "elevador", 123, "Bicicletário", "Elevador "]),
    ["Elevador", "Bicicletário"],
  );
});

test("normalizeMetroStationsResponse degrades silently on legacy stations and drops prototype keys", () => {
  const normalized = normalizeMetroStationsResponse({
    CTL: {
      nome: "Central",
      linha: "Comum",
      plataformas: { "1": "Sentido Terminais" },
      services: ["Elevador", "WI-FI Gratuito"],
      entrances: [
        { osmNodeId: 2846210536, lat: -15.7936, lng: -47.8834, name: "Central", wheelchair: "yes" },
      ],
      source: OSM_SOURCE,
    },
    LEGACY: {
      nome: "Estação Antiga",
      linha: "Ceilândia",
      plataformas: { "1": "Sentido Central" },
    },
    constructor: { nome: "Bad", linha: "Comum", plataformas: {} },
  });

  assert.equal(normalized.CTL?.entrances?.length, 1);
  assert.deepEqual(normalized.CTL?.services, ["Elevador", "WI-FI Gratuito"]);
  assert.equal(normalized.CTL?.source?.attribution, "© OpenStreetMap contributors");

  assert.equal(normalized.LEGACY?.nome, "Estação Antiga");
  assert.equal(normalized.LEGACY?.entrances, undefined);
  assert.equal(normalized.LEGACY?.services, undefined);
  assert.equal(normalized.LEGACY?.source, undefined);
  assert.equal(Object.hasOwn(normalized, "constructor"), false);
  assert.equal(normalizeMetroStation({ nome: "", linha: "Comum", plataformas: {} }), null);
});

test("entranceDisplayName, wheelchairAccessLabel and summarizeStationEntrances format cleanly", () => {
  const mixed: MetroStationEntrance[] = [
    { osmNodeId: 1, lat: -15.8, lng: -47.88, name: "Galeria", wheelchair: "yes" },
    { osmNodeId: 2, lat: -15.801, lng: -47.881, name: "Galeria", wheelchair: "limited" },
    { osmNodeId: 3, lat: -15.802, lng: -47.882, name: "EQS 112", wheelchair: "no" },
    { osmNodeId: 4, lat: -15.803, lng: -47.883, name: null, wheelchair: null },
  ];

  assert.equal(entranceDisplayName(mixed[0], 0, mixed), "Acesso 1 · Galeria");
  assert.equal(entranceDisplayName(mixed[1], 1, mixed), "Acesso 2 · Galeria");
  assert.equal(entranceDisplayName(mixed[2], 2, mixed), "EQS 112");
  assert.equal(entranceDisplayName(mixed[3], 3, mixed), "Acesso 4");

  assert.equal(wheelchairAccessLabel("yes"), "Acessível");
  assert.equal(wheelchairAccessLabel("limited"), "Acesso limitado");
  assert.equal(wheelchairAccessLabel("no"), "Não acessível");
  assert.equal(wheelchairAccessLabel(null), null);

  const summary = summarizeStationEntrances(mixed);
  assert.equal(summary.countLabel, "4 acessos mapeados");
  assert.equal(
    summary.wheelchairSummary,
    "1 acessível para cadeira de rodas · 1 limitado",
  );

  const allNo = summarizeStationEntrances([
    { osmNodeId: 1, lat: -15.8, lng: -47.88, name: null, wheelchair: "no" },
    { osmNodeId: 2, lat: -15.8, lng: -47.88, name: null, wheelchair: "no" },
  ]);
  assert.equal(allNo.wheelchairSummary, "Sem acesso acessível marcado no OSM");

  const allUnknown = summarizeStationEntrances([
    { osmNodeId: 1, lat: -15.8, lng: -47.88, name: null, wheelchair: null },
  ]);
  assert.equal(allUnknown.countLabel, "1 acesso mapeado");
  assert.equal(allUnknown.wheelchairSummary, null);
});

test("findNearestEntrance picks the closest entrance and formats distances", () => {
  const entrances: MetroStationEntrance[] = [
    { osmNodeId: 1, lat: -15.8065, lng: -47.8885, name: "Sul", wheelchair: "yes" },
    { osmNodeId: 2, lat: -15.8053, lng: -47.8897, name: "Norte", wheelchair: null },
  ];

  const nearest = findNearestEntrance(entrances, { lat: -15.8054, lng: -47.8896 });
  assert.equal(nearest?.entrance.osmNodeId, 2);
  assert.equal(nearest?.index, 1);
  assert.ok((nearest?.distanceMeters ?? 999) < 30);

  assert.equal(findNearestEntrance(entrances, null), null);
  assert.equal(findNearestEntrance(entrances, { lat: 0, lng: 0 }), null);
  assert.equal(findNearestEntrance([], { lat: -15.8, lng: -47.88 }), null);

  assert.equal(formatEntranceDistance(42), "42 m");
  assert.equal(formatEntranceDistance(1350), "1,4 km");
  assert.equal(formatEntranceDistance(-5), "");
});

test("metro entrance GeoJSON layer enforces zoom 15 and escapes popup HTML", () => {
  assert.equal(METRO_ENTRANCES_MIN_ZOOM, 15);

  const empty = createMetroEntrancesFeatureCollection(undefined);
  assert.equal(empty.features.length, 0);

  const collection = createMetroEntrancesFeatureCollection({
    nome: "Central",
    linha: "Comum",
    plataformas: { "1": "Sentido Terminais" },
    entrances: [
      { osmNodeId: 1, lat: -15.7936, lng: -47.8834, name: "Entrada <b>A</b>", wheelchair: "yes" },
    ],
  });

  assert.equal(collection.features.length, 1);
  assert.deepEqual(collection.features[0].geometry.coordinates, [-47.8834, -15.7936]);
  assert.equal(collection.features[0].properties?.wheelchair, "yes");

  const popupHtml = metroEntrancePopup(collection.features[0].properties ?? {});
  assert.ok(!popupHtml.includes("<b>"));
  assert.ok(popupHtml.includes("Acessível"));
  assert.ok(popupHtml.includes("Estação Central"));
});
