import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  getStopInfrastructure,
  getStopInfrastructureChips,
  parseStopInfrastructure,
} from "../lib/transport/infrastructure.ts";

const OSM_SOURCE = {
  provider: "OpenStreetMap",
  attribution: "© OpenStreetMap contributors",
  url: "https://www.openstreetmap.org/copyright",
  updatedAt: "2026-12-27T11:46:35Z",
};

function mockFetch(t: TestContext, replies: Response[]) {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(new URL(url).pathname);
    return replies.shift() ?? Response.json({}, { status: 404 });
  });
  return calls;
}

test("parseStopInfrastructure validates booleans, numbers, and source at the boundary", () => {
  const parsed = parseStopInfrastructure({
    stopId: "21807393",
    name: "Av. SAMDU Sul - QSD 18",
    shelter: true,
    bench: false,
    distanceMeters: 3.4,
    osmNodeId: 10744495224,
    source: OSM_SOURCE,
  });

  assert.deepEqual(parsed, {
    stopId: "21807393",
    name: "Av. SAMDU Sul - QSD 18",
    shelter: true,
    bench: false,
    distanceMeters: 3,
    osmNodeId: 10744495224,
    source: {
      provider: "OpenStreetMap",
      attribution: "© OpenStreetMap contributors",
      url: "https://www.openstreetmap.org/copyright",
      updatedAt: "2026-12-27T11:46:35Z",
    },
  });

  // Non-boolean shelter/bench values become null (unknown), unsafe source URL is rejected.
  const dirty = parseStopInfrastructure({
    stopId: 42,
    name: "  ",
    shelter: "yes",
    bench: 1,
    distanceMeters: -10,
    osmNodeId: 0,
    source: { attribution: "OSM", url: "javascript:void(0)" },
  });
  assert.deepEqual(dirty, {
    stopId: "42",
    name: null,
    shelter: null,
    bench: null,
    distanceMeters: null,
    osmNodeId: null,
    source: null,
  });

  assert.equal(parseStopInfrastructure(null), null);
  assert.equal(parseStopInfrastructure({ shelter: true }), null);
});

test("getStopInfrastructureChips shows chips only for non-null booleans and hides unknown fields", () => {
  assert.deepEqual(
    getStopInfrastructureChips(
      parseStopInfrastructure({
        stopId: "1",
        shelter: true,
        bench: true,
      }),
    ),
    [
      { kind: "shelter", present: true, label: "Com abrigo" },
      { kind: "bench", present: true, label: "Com banco" },
    ],
  );

  assert.deepEqual(
    getStopInfrastructureChips(
      parseStopInfrastructure({
        stopId: "2",
        shelter: false,
        bench: null,
      }),
    ),
    [{ kind: "shelter", present: false, label: "Sem abrigo" }],
  );

  assert.deepEqual(
    getStopInfrastructureChips(
      parseStopInfrastructure({
        stopId: "3",
        shelter: null,
        bench: true,
      }),
    ),
    [{ kind: "bench", present: true, label: "Com banco" }],
  );

  assert.deepEqual(
    getStopInfrastructureChips(
      parseStopInfrastructure({
        stopId: "4",
        shelter: false,
        bench: false,
      }),
    ),
    [
      { kind: "shelter", present: false, label: "Sem abrigo" },
      { kind: "bench", present: false, label: "Sem banco" },
    ],
  );

  assert.deepEqual(
    getStopInfrastructureChips(
      parseStopInfrastructure({
        stopId: "5",
        shelter: null,
        bench: null,
      }),
    ),
    [],
  );

  assert.deepEqual(getStopInfrastructureChips(null), []);
});

test("getStopInfrastructure validates stopId and degrades silently on 404 and 503", async (t) => {
  const calls = mockFetch(t, [
    Response.json({
      stopId: "21807393",
      name: "Parada Teste",
      shelter: true,
      bench: true,
      distanceMeters: 3,
      osmNodeId: 10744495224,
      source: OSM_SOURCE,
    }),
    Response.json({ error: "Parada desconhecida." }, { status: 404 }),
    Response.json({ error: "Índice incompleto." }, { status: 503 }),
  ]);

  const ok = await getStopInfrastructure(21807393);
  assert.equal(ok?.shelter, true);
  assert.equal(ok?.bench, true);

  assert.equal(await getStopInfrastructure(99999999), null);
  assert.equal(await getStopInfrastructure(21807393), null);
  assert.equal(await getStopInfrastructure(0), null);
  assert.equal(await getStopInfrastructure(-1), null);
  assert.equal(await getStopInfrastructure(Number.NaN), null);

  assert.deepEqual(calls, [
    "/stops/21807393/infrastructure",
    "/stops/99999999/infrastructure",
    "/stops/21807393/infrastructure",
  ]);
});
