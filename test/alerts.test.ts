import test from "node:test";
import assert from "node:assert/strict";
import {
  busLineAlerts,
  networkAlerts,
  parseServiceAlerts,
  readDismissedAlerts,
  stationAlerts,
  writeDismissedAlerts,
  type ServiceAlert,
} from "../lib/transport/alerts.ts";

const alert = (id: string, targets: ServiceAlert["targets"], kind = "advisory"): ServiceAlert => ({
  id, kind, targets, source: "Metrô-DF", title: id, description: "",
});
const everyone = alert("everyone", []);
const metro = alert("metro", [{ line: "metro" }], "interruption");
const platform = alert("platform", [{ line: "metro", stationCode: "SAM", platform: "3" }], "platform_status");
const bus = alert("bus", [{ line: "0.224" }, { routeId: "685437" }], "interruption");
const all = [everyone, metro, platform, bus];
const ids = (alerts: ServiceAlert[]) => alerts.map((item) => item.id);

test("only alerts about the whole network or metro go over the map", () => {
  assert.deepEqual(ids(networkAlerts(all)), ["everyone", "metro"]);
});

test("stations and lines get only the alerts about them", () => {
  assert.deepEqual(ids(stationAlerts(all, "SAM", "3")), ["metro", "platform"]);
  assert.deepEqual(ids(stationAlerts(all, "SAM", "4")), ["metro"]);
  assert.deepEqual(ids(stationAlerts(all, "CTL", "3")), ["metro"]);
  assert.deepEqual(ids(busLineAlerts(all, "0.224")), ["bus"]);
  assert.deepEqual(ids(busLineAlerts(all, "0.225", 685437)), ["bus"]);
  assert.deepEqual(busLineAlerts(all, "0.225", 1), []);
});

test("malformed payloads and alerts are ignored", () => {
  for (const payload of [null, undefined, "x", {}, { alerts: {} }]) assert.equal(parseServiceAlerts(payload), null);
  assert.deepEqual(parseServiceAlerts({ alerts: [null, {}, { id: 1 }, everyone] }), [everyone]);
});

test("dismissed alerts survive a reload and unreadable storage", (t) => {
  const store = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  writeDismissedAlerts(["metro"]);
  assert.deepEqual(readDismissedAlerts(), ["metro"]);
  store.set("antiwalk-dismissed-alerts", "{broken");
  assert.deepEqual(readDismissedAlerts(), []);
});
