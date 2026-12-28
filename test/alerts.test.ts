import test from "node:test";
import assert from "node:assert/strict";
import {
  DISMISSED_ALERTS_STORAGE_KEY,
  dismissAlertId,
  filterBusLineAlerts,
  filterNetworkWideAlerts,
  filterStationAlerts,
  formatServiceAlert,
  getServiceAlerts,
  isNetworkWideAlert,
  parseSafeHttpUrl,
  parseServiceAlertsPayload,
  parseServiceAlertsWsMessage,
  readDismissedAlertIds,
  readDismissedAlertIdsOnServer,
  replaceStationCodesInText,
  resetDismissedAlertsForTests,
  subscribeDismissedAlerts,
  type ServiceAlert,
} from "../lib/transport/alerts.ts";

function installMockBrowserStorage({ throwOnSet = false, throwOnGet = false } = {}) {
  const backing = new Map<string, string>();
  const listeners = new Map<string, Set<(event: Event) => void>>();

  const mockStorage: Storage = {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key: string) {
      if (throwOnGet) throw new Error("storage blocked");
      return backing.has(key) ? backing.get(key)! : null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(key: string) {
      if (throwOnSet) throw new Error("storage blocked");
      backing.delete(key);
    },
    setItem(key: string, value: string) {
      if (throwOnSet) throw new Error("QuotaExceededError");
      backing.set(key, value);
    },
  };

  const mockWindow = {
    addEventListener(type: string, fn: (event: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: Event) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event: Event) {
      for (const fn of [...(listeners.get(event.type) ?? [])]) {
        fn(event);
      }
      return true;
    },
  };

  const prevStorage = globalThis.localStorage;
  const prevWindow = globalThis.window;

  Object.defineProperty(globalThis, "localStorage", {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  return {
    backing,
    restore() {
      Object.defineProperty(globalThis, "localStorage", {
        value: prevStorage,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    },
  };
}

test("parseServiceAlertsPayload validates structure, sanitizes URLs, and deduplicates IDs", () => {
  assert.equal(parseServiceAlertsPayload(null), null);
  assert.equal(parseServiceAlertsPayload("bad"), null);
  assert.equal(parseServiceAlertsPayload({ alerts: "not-array" }), null);

  assert.equal(parseSafeHttpUrl("https://metro.df.gov.br/aviso"), "https://metro.df.gov.br/aviso");
  assert.equal(parseSafeHttpUrl("javascript:alert(1)"), undefined);
  assert.equal(parseSafeHttpUrl("data:text/html,hi"), undefined);
  assert.equal(parseSafeHttpUrl("not a url"), undefined);

  const parsed = parseServiceAlertsPayload({
    alerts: [
      null,
      { id: "", title: "Sem id" },
      { id: "empty-text", title: "  ", description: " " },
      {
        id: "platform:SAM:3",
        source: "Metrô-DF",
        kind: "platform_status",
        title: "Aviso da plataforma 3 em SAM",
        description: "Ponto não instalado.",
        targets: [
          { stationCode: "SAM", platform: 3, line: "metro" },
          {},
          "invalid",
        ],
        url: "javascript:void(0)",
      },
      // Duplicate ID should be ignored
      {
        id: "platform:SAM:3",
        source: "Duplicate",
        kind: "interruption",
        title: "Duplicado",
        description: "Ignorar",
        targets: [],
      },
      {
        id: "ext:1",
        source: "SEMOB",
        kind: "INTERRUPTION",
        title: "Desvio na EPTG",
        description: "Faixa exclusiva bloqueada.",
        targets: [{ routeId: "685437", line: "0.224", stopId: 21804082 }],
        url: "https://semob.df.gov.br/desvio",
        startAt: "2026-12-28T03:00:00.000Z",
        endAt: "invalid-date",
      },
    ],
    total: 2,
    sources: {
      external: "available",
      metro: "available",
      observedPlatforms: 55,
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.alerts.length, 2);
  assert.equal(parsed.sources.external, "available");
  assert.equal(parsed.sources.metro, "available");
  assert.equal(parsed.sources.observedPlatforms, 55);

  const [first, second] = parsed.alerts;
  assert.equal(first.id, "platform:SAM:3");
  assert.equal(first.url, undefined);
  assert.deepEqual(first.targets, [{ stationCode: "SAM", platform: "3", line: "metro" }]);

  assert.equal(second.id, "ext:1");
  assert.equal(second.kind, "interruption");
  assert.deepEqual(second.targets, [{ routeId: 685437, line: "0.224", stopId: 21804082 }]);
  assert.equal(second.url, "https://semob.df.gov.br/desvio");
  assert.equal(second.startAt, "2026-12-28T03:00:00.000Z");
  assert.equal(second.endAt, undefined);
});

test("parseServiceAlertsWsMessage only accepts service:alerts topic with valid payload", () => {
  assert.equal(parseServiceAlertsWsMessage({ topic: "metro:trains", data: { alerts: [] } }), null);
  assert.equal(parseServiceAlertsWsMessage({ topic: "service:alerts", data: null }), null);

  const parsed = parseServiceAlertsWsMessage({
    topic: "service:alerts",
    data: {
      alerts: [
        {
          id: "metro:sched:1",
          source: "Metrô-DF",
          kind: "schedule_change",
          title: "Horário especial hoje",
          description: "Funcionamento até 00h30.",
          targets: [],
        },
      ],
      total: 1,
      sources: { external: "disabled", metro: "available", observedPlatforms: 55 },
    },
    isUpdate: false,
  });

  assert.ok(parsed);
  assert.equal(parsed.alerts.length, 1);
  assert.equal(parsed.alerts[0].id, "metro:sched:1");
});

test("network-wide, station, and bus line alert filters enforce scoping and priority", () => {
  const alerts: ServiceAlert[] = [
    {
      id: "platform:SAM:3",
      source: "Metrô-DF",
      kind: "platform_status",
      title: "Aviso da plataforma 3 em SAM",
      description: "Ponto não instalado.",
      targets: [{ stationCode: "SAM", platform: "3", line: "metro" }],
    },
    {
      id: "platform:untargeted",
      source: "Metrô-DF",
      kind: "platform_status",
      title: "Falha de leitura",
      description: "Ponto não instalado.",
      targets: [],
    },
    {
      id: "bus:adv:0224",
      source: "SEMOB",
      kind: "advisory",
      title: "Desvio na 0.224",
      description: "Obra no Gama.",
      targets: [{ line: "0.224", routeId: 685437 }],
    },
    {
      id: "net:adv",
      source: "SEMOB",
      kind: "advisory",
      title: "Aviso geral",
      description: "Evento na Esplanada.",
      targets: [],
    },
    {
      id: "metro:sched",
      source: "Metrô-DF",
      kind: "schedule_change",
      title: "Horário especial do Metrô",
      description: "Operação estendida.",
      targets: [{ line: "metro" }],
    },
    {
      id: "bus:int:0110",
      source: "SEMOB",
      kind: "interruption",
      title: "Trecho interrompido",
      description: "Bloqueio no Eixão.",
      targets: [{ line: "0.110" }],
    },
  ];

  // platform_status is NEVER network-wide, even with empty targets
  assert.equal(isNetworkWideAlert(alerts[0]), false);
  assert.equal(isNetworkWideAlert(alerts[1]), false);
  // Targeted advisory is NOT network-wide
  assert.equal(isNetworkWideAlert(alerts[2]), false);
  // Untargeted advisory, schedule_change, and interruption ARE network-wide
  assert.equal(isNetworkWideAlert(alerts[3]), true);
  assert.equal(isNetworkWideAlert(alerts[4]), true);
  assert.equal(isNetworkWideAlert(alerts[5]), true);

  // Sorted by priority: interruption -> schedule_change -> advisory
  const networkWide = filterNetworkWideAlerts(alerts);
  assert.deepEqual(
    networkWide.map((a) => a.id),
    ["bus:int:0110", "metro:sched", "net:adv"],
  );

  // Dismissed IDs are excluded
  const afterDismiss = filterNetworkWideAlerts(alerts, ["bus:int:0110", "net:adv"]);
  assert.deepEqual(
    afterDismiss.map((a) => a.id),
    ["metro:sched"],
  );

  // Station alerts for SAM include SAM platform_status and metro-wide alerts (not bus alerts)
  const samAlerts = filterStationAlerts(alerts, "sam");
  assert.deepEqual(
    samAlerts.map((a) => a.id),
    ["metro:sched", "platform:SAM:3", "platform:untargeted"],
  );

  // Station alerts for CTL include metro-wide alerts, not SAM's platform_status
  const ctlAlerts = filterStationAlerts(alerts, "CTL");
  assert.deepEqual(
    ctlAlerts.map((a) => a.id),
    ["metro:sched", "platform:untargeted"],
  );

  // Bus line alerts match by line or routeId and exclude metro alerts
  const line0224 = filterBusLineAlerts(alerts, { line: "0.224", routeId: 685437 });
  assert.deepEqual(
    line0224.map((a) => a.id),
    ["bus:adv:0224"],
  );
  const byRouteIdOnly = filterBusLineAlerts(alerts, { routeId: 685437 });
  assert.deepEqual(
    byRouteIdOnly.map((a) => a.id),
    ["bus:adv:0224"],
  );
  assert.deepEqual(filterBusLineAlerts(alerts, { line: "0.999" }), []);
});

test("formatServiceAlert replaces station code with station name and rewords platform_status so it never reads like a closure", () => {
  const platformAlert: ServiceAlert = {
    id: "platform:SAM:3",
    source: "Metrô-DF",
    kind: "platform_status",
    title: "Aviso da plataforma 3 em SAM",
    description: "Ponto não instalado.",
    targets: [{ stationCode: "SAM", platform: "3", line: "metro" }],
  };

  // Using API station name (without "Estação" prefix)
  const formattedApi = formatServiceAlert(platformAlert, { SAM: { nome: "Terminal Samambaia" } });
  assert.equal(formattedApi.tone, "info");
  assert.equal(formattedApi.badgeLabel, "Painel ao vivo");
  assert.equal(formattedApi.title, "Aviso da plataforma 3 na Estação Terminal Samambaia");
  assert.ok(!formattedApi.title.includes("SAM"));
  assert.ok(!formattedApi.description.includes("Ponto não instalado"));
  assert.match(formattedApi.description, /plataforma 3/i);
  assert.match(formattedApi.description, /não indica estação fechada/i);

  // Using catalog fallback when stationNames map is omitted
  const formattedCatalog = formatServiceAlert(platformAlert);
  assert.equal(formattedCatalog.title, "Aviso da plataforma 3 na Estação Terminal Samambaia");

  // Numeric station code "102" replaces "em 102" without touching unrelated numbers or already-expanded names
  const replaced102 = replaceStationCodesInText(
    "Aviso da plataforma 2 em 102 — intervalo de 10 min",
    ["102"],
    { "102": "102 Sul" },
  );
  assert.equal(replaced102, "Aviso da plataforma 2 na Estação 102 Sul — intervalo de 10 min");

  assert.equal(
    replaceStationCodesInText("Aviso na Estação 102 Sul", ["102"], { "102": "102 Sul" }),
    "Aviso na Estação 102 Sul",
  );
  assert.equal(
    replaceStationCodesInText("Retorno previsto em 108 min", []),
    "Retorno previsto em 108 min",
  );

  // Interruption and schedule_change keep proper tone and badges
  const interruption = formatServiceAlert({
    id: "int:1",
    source: "Metrô-DF",
    kind: "interruption",
    title: "Interrupção em CTL",
    description: "Trens parados em CTL.",
    targets: [{ stationCode: "CTL" }],
  });
  assert.equal(interruption.tone, "critical");
  assert.equal(interruption.badgeLabel, "Interrupção");
  assert.equal(interruption.title, "Interrupção na Estação Central");
  assert.equal(interruption.description, "Trens parados na Estação Central.");
});

test("dismissed alert IDs persist safely in localStorage and fall back to memory on storage errors", () => {
  assert.deepEqual(readDismissedAlertIdsOnServer(), []);

  const env = installMockBrowserStorage();
  resetDismissedAlertsForTests();
  try {
    assert.deepEqual(readDismissedAlertIds(), []);
    assert.equal(dismissAlertId("  "), false);

    assert.equal(dismissAlertId("alert-1"), true);
    assert.equal(dismissAlertId("alert-2"), true);
    assert.equal(dismissAlertId("alert-1"), true); // deduped
    assert.deepEqual(readDismissedAlertIds(), ["alert-2", "alert-1"]);

    // Storage event filters by key
    let notifications = 0;
    const unsub = subscribeDismissedAlerts(() => {
      notifications += 1;
    });
    globalThis.window.dispatchEvent(Object.assign(new Event("storage"), { key: "other-key" }));
    assert.equal(notifications, 0);
    globalThis.window.dispatchEvent(
      Object.assign(new Event("storage"), { key: DISMISSED_ALERTS_STORAGE_KEY }),
    );
    assert.equal(notifications, 1);
    unsub();
  } finally {
    env.restore();
    resetDismissedAlertsForTests();
  }

  // Fallback to memory when localStorage throws
  const blocked = installMockBrowserStorage({ throwOnSet: true });
  resetDismissedAlertsForTests();
  try {
    assert.equal(dismissAlertId("alert-mem"), false);
    assert.deepEqual(readDismissedAlertIds(), ["alert-mem"]);
  } finally {
    blocked.restore();
    resetDismissedAlertsForTests();
  }
});

test("getServiceAlerts sends optional query filters and degrades cleanly on empty payload", async () => {
  const requestedUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        alerts: [],
        total: 0,
        sources: { external: "disabled", metro: "available", observedPlatforms: 12 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const all = await getServiceAlerts();
    assert.equal(all.alerts.length, 0);
    assert.equal(all.sources.observedPlatforms, 12);
    assert.match(requestedUrls[0], /\/alerts$/);

    await getServiceAlerts({
      line: "0.224",
      routeId: 685437,
      stationCode: "SAM",
      stopId: 21804082,
    });
    const parsedUrl = new URL(requestedUrls[1]);
    assert.equal(parsedUrl.pathname, "/alerts");
    assert.equal(parsedUrl.searchParams.get("line"), "0.224");
    assert.equal(parsedUrl.searchParams.get("routeId"), "685437");
    assert.equal(parsedUrl.searchParams.get("stationCode"), "SAM");
    assert.equal(parsedUrl.searchParams.get("stopId"), "21804082");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
