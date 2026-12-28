import assert from "node:assert/strict";
import test from "node:test";
import { createMetroEntranceFeatures } from "../lib/map/features.ts";
import { crowdingLabel } from "../lib/transport/crowding.ts";
import { stopInfrastructureLabel } from "../lib/transport/stop-board.ts";

test("a lotação some quando o relato vence ou não existe", () => {
  const now = Date.parse("2026-12-28T08:00:00Z");
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  assert.equal(crowdingLabel({ level: "crowded", updatedAt: at(-3), expiresAt: at(15) }, now), "Lotado · há 3 min");
  assert.equal(crowdingLabel({ level: "empty", updatedAt: at(0), expiresAt: at(18) }, now), "Vazio · agora");
  assert.equal(crowdingLabel({ level: "moderate", updatedAt: at(-18), expiresAt: at(0) }, now), null);
  assert.equal(crowdingLabel(null, now), null);
});

test("a estrutura da parada só afirma o que o mapa informa", () => {
  assert.equal(stopInfrastructureLabel({ shelter: true, bench: false }), "Com abrigo · Sem banco");
  assert.equal(stopInfrastructureLabel({ shelter: null, bench: true }), "Com banco");
  assert.equal(stopInfrastructureLabel({ shelter: null, bench: null }), "");
});

test("os acessos da estação vão para o mapa em longitude e latitude", () => {
  const station = { nome: "Central", linha: "Comum", plataformas: {}, entrances: [{ lat: -15.79, lng: -47.88, wheelchair: null }] };
  assert.deepEqual(createMetroEntranceFeatures(station).features[0].geometry.coordinates, [-47.88, -15.79]);
  assert.deepEqual(createMetroEntranceFeatures(undefined).features, []);
});
