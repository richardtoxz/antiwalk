import assert from "node:assert/strict";
import test from "node:test";
import { findLines, indexLines } from "../lib/transport/line-search.ts";

const lines = ["0.110", "110.2", "0.762", "0.759"];
const names = new Map([
  ["0.110", "Rodoviária Do Plano Piloto/UnB"], ["110.2", "Rodoviária/UnB(L2 Norte)"],
  ["0.762", "Itapoã-Paranoá/Rod. Plano Piloto"], ["0.759", "Itapoã/W3 Norte"],
]);
const find = (query: string) => findLines(indexLines(lines, names), query);

test("a busca acha a linha pelo número ou pelos lugares do nome, sem ligar para acentos", () => {
  assert.deepEqual(find("110"), { byNumber: true, lines: ["0.110", "110.2"] });
  assert.deepEqual(find("Linha 0.110"), { byNumber: true, lines: ["0.110"] });
  assert.deepEqual(find("itapoa"), { byNumber: false, lines: ["0.762", "0.759"] });
  assert.deepEqual(find("W3, itapoã"), { byNumber: false, lines: ["0.759"] });
  for (const query of ["", " ", "it", "...", "lugar nenhum"]) assert.deepEqual(find(query).lines, [], query);
  assert.deepEqual(findLines(indexLines(lines), "itapoa").lines, []);
});

test("a busca acha a linha como as pessoas escrevem", () => {
  for (const query of ["0110", "0,110", "0 110", "ônibus 0.110"]) assert.deepEqual(find(query).lines, ["0.110"], query);
  assert.deepEqual(find("1102"), { byNumber: true, lines: ["110.2"] });
  assert.deepEqual(find("0762").lines, ["0.762"]);
  assert.deepEqual(find("Itapoã para rodoviária").lines, ["0.762"], "Rod. é Rodoviária e 'para' não conta");
  assert.deepEqual(find("itapua w3").lines, ["0.759"], "uma letra errada");
  assert.deepEqual(find("110 rodoviaria").lines, ["0.110", "110.2"]);
  const places = new Map([["1", "Gama/Setor O"], ["2", "Setor P Sul/Setor Oeste"], ["3", "Guará II/Asa Sul"]]);
  const named = (query: string) => findLines(indexLines(["1", "2", "3"], places), query).lines;
  assert.deepEqual(named("setor o"), ["1"], "uma letra sozinha é a palavra inteira");
  assert.deepEqual(named("p sul"), ["2"]);
  assert.deepEqual(named("guara 2"), ["3"]);
});
