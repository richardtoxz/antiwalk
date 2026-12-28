import assert from "node:assert/strict";
import test from "node:test";
import { resetConnectionForTests } from "../lib/transport/connection.ts";
import { departuresByHour, getStopTimetable, remainingDeparturesLabel, scheduledLabel, stopDepartures, timetableDays } from "../lib/transport/timetable.ts";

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

test("sem internet, os horários da parada vêm da cópia do aparelho, só do mesmo dia", async (t) => {
  t.after(resetConnectionForTests);
  const timetable = { stopId: 7, date: "2026-12-28", unconfirmed: false, lines: [] };
  const fetched = t.mock.method(globalThis, "fetch", async () => Response.json(timetable));
  assert.deepEqual(await getStopTimetable(7, "2026-12-28"), timetable);
  fetched.mock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
  assert.deepEqual(await getStopTimetable(7, "2026-12-28"), timetable);
  await assert.rejects(getStopTimetable(7, "2026-12-29"));
  await assert.rejects(getStopTimetable(7, "2027-01-04"), "a segunda-feira seguinte");
});

test("os ônibus da parada saem em ordem de horário, de todas as linhas ou de uma", () => {
  const line = (name: string, headsign: string, times: string[]) => ({ routeId: 1, line: name, headsign, departures: times.map(at) });
  const timetable = { stopId: 1, date: "2026-12-28", unconfirmed: false, lines: [
    line("0.110", "Rodoviária", ["05:10", "07:00"]), line("0.110", "Gama", ["06:20"]), line("0.111", "Gama", ["06:00"]),
  ] };
  const shown = (only: string | null) => stopDepartures(timetable, only).map((d) => `${d.line} ${d.headsign} ${d.at.slice(11, 16)}`);
  assert.deepEqual(shown(null), ["0.110 Rodoviária 08:10", "0.111 Gama 09:00", "0.110 Gama 09:20", "0.110 Rodoviária 10:00"]);
  assert.deepEqual(shown("0.111"), ["0.111 Gama 09:00"]);
  assert.deepEqual(stopDepartures(undefined), []);
  assert.equal(scheduledLabel(timetable, Date.parse(at("06:10"))), "Programado: 0.110 06:20 · 0.110 07:00");
  assert.equal(scheduledLabel(timetable, Date.parse(at("08:00"))), "");
});
