import assert from "node:assert/strict";
import test from "node:test";
import { departuresByHour, remainingDeparturesLabel, timetableDays } from "../lib/transport/timetable.ts";

const at = (time: string) => new Date(`2026-12-28T${time}:00-03:00`).toISOString();

test("os dias do quadro são hoje, amanhã e o próximo fim de semana, no fuso de Brasília", () => {
  const labels = (time: string) => timetableDays(Date.parse(time)).map((day) => `${day.label} ${day.date}`);
  assert.deepEqual(labels("2026-12-28T23:30:00-03:00"), [
    "Hoje 2026-12-28", "Amanhã 2026-12-29", "Sábado 02/01 2027-01-02", "Domingo 03/01 2027-01-03",
  ]);
  assert.deepEqual(labels("2027-01-01T08:00:00-03:00"), [
    "Hoje 2027-01-01", "Amanhã 2027-01-02", "Domingo 03/01 2027-01-03",
  ]);
});

test("o resumo diz a próxima e a última saída do dia", () => {
  const departures = [at("05:10"), at("05:40"), at("23:40")];
  assert.equal(remainingDeparturesLabel(departures, Date.parse(at("05:20"))), "Próxima às 05:40, última às 23:40");
  assert.equal(remainingDeparturesLabel(departures, Date.parse(at("06:00"))), "Última saída de hoje às 23:40");
  assert.equal(remainingDeparturesLabel(departures, Date.parse(at("23:41"))), "Sem mais saídas hoje. A última foi às 23:40");
  assert.equal(remainingDeparturesLabel([], 0), "Sem saídas hoje");
  assert.deepEqual(departuresByHour(departures).map(([hour, times]) => [hour, times.length]), [["05", 2], ["23", 1]]);
});
