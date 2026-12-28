import assert from "node:assert/strict";
import test from "node:test";
import { findLines } from "../lib/transport/line-search.ts";

const lines = ["0.110", "110.2", "0.762", "0.759"];
const names = new Map([
  ["0.110", "Rodoviária Do Plano Piloto/UnB"], ["110.2", "Rodoviária/UnB(L2 Norte)"],
  ["0.762", "Itapoã-Paranoá/Rod. Plano Piloto"], ["0.759", "Itapoã/W3 Norte"],
]);
const find = (query: string) => findLines(lines, names, query);

test("a busca acha a linha pelo número ou pelos lugares do nome, sem ligar para acentos", () => {
  assert.deepEqual(find("110"), { byNumber: true, lines: ["0.110", "110.2"] });
  assert.deepEqual(find("Linha 0.110"), { byNumber: true, lines: ["0.110"] });
  assert.deepEqual(find("itapoa"), { byNumber: false, lines: ["0.762", "0.759"] });
  assert.deepEqual(find("W3, itapoã"), { byNumber: false, lines: ["0.759"] });
  for (const query of ["", " ", "it", "...", "lugar nenhum"]) assert.deepEqual(find(query).lines, [], query);
  assert.deepEqual(findLines(lines, undefined, "itapoa").lines, []);
});
