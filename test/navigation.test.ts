import test from "node:test";
import assert from "node:assert/strict";
import { readLinkTarget, readPlanLink, writeLinkTarget, writePlanLink } from "../lib/navigation/share-link.ts";
import { createSelectionStore, isSelection, recentsStore, rememberSearch } from "../lib/navigation/selection-store.ts";
import {
  MAX_FAVORITES,
  lineSelection,
  readFavorites,
  stationSelection,
  toggleFavorite,
} from "../lib/navigation/favorites.ts";
import {
  clearSavedPlace,
  isValidSavedPlace,
  readSavedPlaces,
  readSavedPlacesOnServer,
  resetSavedPlacesCacheForTests,
  saveSavedPlace,
} from "../lib/navigation/saved-places.ts";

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

  Object.defineProperty(globalThis, "localStorage", { value: mockStorage, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true, writable: true });

  return {
    backing,
    restore() {
      Object.defineProperty(globalThis, "localStorage", { value: prevStorage, configurable: true, writable: true });
      Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
    },
  };
}

test("o link de uma rota abre a mesma busca e nunca diz onde está quem compartilhou", () => {
  const home = { name: "SQS 308, Bloco A & B", lat: -15.812345, lng: -47.901234 };
  const work = { name: "Taguatinga Centro", lat: -15.833, lng: -48.056 };
  assert.deepEqual(readPlanLink(writePlanLink(home, work)), {
    from: { ...home, lat: -15.81235, lng: -47.90123 },
    goTo: work,
  });
  const link = writePlanLink({ ...home, name: "Minha localização" }, work);
  assert.equal(link, "?para=-15.83300,-48.05600,Taguatinga%20Centro");
  assert.deepEqual(readPlanLink(link), { from: null, goTo: work });
  assert.equal(readPlanLink("?para=-15.83300,-48.05600")?.goTo.name, "Local no mapa");
  for (const bad of ["", "?linha=0.110", "?para=", "?para=Taguatinga", "?para=-95.10,-48.05", "?para=1,2,x", "?de=-15.8,-47.9"]) {
    assert.equal(readPlanLink(bad), null, bad);
  }
});

test("links open a line with its direction or a station", () => {
  assert.deepEqual(readLinkTarget("?linha=0.110&sentido=1"), { line: "0.110", direction: 1 });
  assert.deepEqual(readLinkTarget("?linha=0.110&sentido= 1 "), { line: "0.110", direction: 1 });
  assert.deepEqual(readLinkTarget("?linha=0.110&sentido=%200%20"), { line: "0.110", direction: 0 });
  assert.deepEqual(readLinkTarget("?linha=147.2"), { line: "147.2" });
  assert.deepEqual(readLinkTarget("?estacao=ctl"), { station: "CTL" });
  assert.deepEqual(readLinkTarget(""), {});
});

test("a link to a stop opens its board, with the name and the place it carries", () => {
  const stop = { stopId: 21807158, name: "Quadra 5, Bloco A & B", lat: -15.799, lng: -47.926 };
  assert.deepEqual(readLinkTarget(writeLinkTarget({ stop })), { stop });
  for (const bad of ["?parada=", "?parada=21807158", "?parada=0,-15.79900,-47.92600,X", "?parada=x,-15.79900,-47.92600", "?parada=5,-95.10,-47.9"]) {
    assert.deepEqual(readLinkTarget(bad), {}, bad);
  }
});

test("malformed or hostile values are ignored symmetrically on read and write", () => {
  assert.deepEqual(readLinkTarget("?linha=<script>&estacao=CTL"), { station: "CTL" });
  assert.deepEqual(readLinkTarget("?linha=0.110&sentido=7"), { line: "0.110" });
  assert.deepEqual(readLinkTarget("?estacao=../../x"), {});

  assert.equal(writeLinkTarget({ line: "<script>", direction: 1 }), "");
  assert.equal(writeLinkTarget({ station: "../../x" }), "");
  assert.equal(writeLinkTarget({ line: "0.110", direction: 7 }), "?linha=0.110");
  assert.equal(writeLinkTarget({ line: " 0.110 ", direction: 1 }), "?linha=0.110&sentido=1");
  assert.equal(writeLinkTarget({ station: " ctl " }), "?estacao=CTL");
});

test("links are written back the same way", () => {
  assert.equal(writeLinkTarget({ line: "0.110", direction: 1 }), "?linha=0.110&sentido=1");
  assert.equal(writeLinkTarget({ line: "0.110", direction: 0 }), "?linha=0.110");
  assert.equal(writeLinkTarget({ station: "CTL" }), "?estacao=CTL");
  assert.equal(writeLinkTarget({}), "");
  for (const search of ["?linha=0.110&sentido=1", "?estacao=GAL"]) {
    assert.equal(writeLinkTarget(readLinkTarget(search)), search);
  }
});

test("selection-store rejects empty identifiers, deduplicates on read, and falls back to memory", () => {
  assert.equal(isSelection({ id: "", type: "line", title: "Linha", subtitle: "", shortName: "0.110" }), false);
  assert.equal(isSelection({ id: "line-1", type: "line", title: "Linha 1", subtitle: "", shortName: "" }), false);
  assert.equal(isSelection({ id: "line-1", type: "line", title: "   ", subtitle: "", shortName: "1" }), false);
  assert.equal(isSelection({ id: "station-CTL", type: "station", title: "Central", subtitle: "", stationCode: "  " }), false);
  assert.equal(isSelection(lineSelection("0.110")), true);
  assert.equal(isSelection(stationSelection("CTL", "Central", "Verde")), true);

  const env = installMockBrowserStorage();
  try {
    const store = createSelectionStore("test-sel-dedup", 4);
    env.backing.set(
      "test-sel-dedup",
      JSON.stringify([
        lineSelection("0.110"),
        { id: "", type: "line", title: "Bad", subtitle: "", shortName: "0.999" },
        { id: "line-empty", type: "line", title: "Empty", subtitle: "", shortName: "" },
        lineSelection("0.110", "Duplicada"),
        stationSelection("CTL", "Central"),
      ]),
    );
    const items = store.read();
    assert.equal(items.length, 2);
    assert.deepEqual(
      items.map((i) => i.id),
      ["line-0.110", "station-CTL"],
    );
    assert.equal(store.write([lineSelection("0.110"), lineSelection("0.110")]), true);
    assert.equal(store.read().length, 1);
  } finally {
    env.restore();
  }

  const blocked = installMockBrowserStorage({ throwOnSet: true });
  try {
    const store = createSelectionStore("test-sel-memory", 4);
    let notified = 0;
    const unsub = store.subscribe(() => {
      notified++;
    });
    const persisted = store.write([lineSelection("0.110")]);
    assert.equal(persisted, false);
    assert.equal(notified, 1);
    assert.deepEqual(
      store.read().map((i) => i.id),
      ["line-0.110"],
    );
    unsub();
  } finally {
    blocked.restore();
  }
});

test("favorites toggleFavorite reports saved, evicted, and persisted accurately", () => {
  const env = installMockBrowserStorage();
  try {
    const add = toggleFavorite(lineSelection("0.110"));
    assert.deepEqual(add, { saved: true, evicted: null, persisted: true });
    assert.equal(readFavorites().length, 1);

    const remove = toggleFavorite(lineSelection("0.110"));
    assert.deepEqual(remove, { saved: false, evicted: null, persisted: true });
    assert.equal(readFavorites().length, 0);

    for (let i = 1; i <= MAX_FAVORITES; i++) {
      const res = toggleFavorite(lineSelection(`0.${i}`));
      assert.equal(res.saved, true);
      assert.equal(res.evicted, null);
    }
    const overflow = toggleFavorite(lineSelection("9.999"));
    assert.equal(overflow.saved, true);
    assert.equal(overflow.persisted, true);
    assert.equal(overflow.evicted?.id, "line-0.1");
    assert.equal(readFavorites().length, MAX_FAVORITES);
  } finally {
    env.restore();
  }

  const blocked = installMockBrowserStorage({ throwOnSet: true });
  try {
    const res = toggleFavorite(stationSelection("ARN", "Arniqueiras"));
    assert.equal(res.saved, true);
    assert.equal(res.persisted, false);
    assert.equal(readFavorites().some((f) => f.id === "station-ARN"), true);
  } finally {
    blocked.restore();
  }
});

test("saved-places validates coordinates, persists home/work, and falls back to memory", () => {
  assert.deepEqual(readSavedPlacesOnServer(), { home: null, work: null });
  assert.equal(isValidSavedPlace({ name: "Casa", lat: -15.79, lng: -47.88 }), true);
  assert.equal(isValidSavedPlace({ name: "", lat: -15.79, lng: -47.88 }), false);
  assert.equal(isValidSavedPlace({ name: "Null Island", lat: 0, lng: 0 }), false);
  assert.equal(isValidSavedPlace({ name: "Bad Lat", lat: 95, lng: -47.88 }), false);
  assert.equal(isValidSavedPlace({ name: "NaN", lat: Number.NaN, lng: -47.88 }), false);

  const env = installMockBrowserStorage();
  resetSavedPlacesCacheForTests();
  try {
    assert.deepEqual(readSavedPlaces(), { home: null, work: null });

    const invalid = saveSavedPlace("home", { name: "Inválido", lat: 0, lng: 0 });
    assert.deepEqual(invalid, { updated: false, persisted: false });
    assert.equal(readSavedPlaces().home, null);

    const savedHome = saveSavedPlace("home", { name: "  Asa Norte  ", lat: -15.76, lng: -47.88, kind: "address" });
    assert.deepEqual(savedHome, { updated: true, persisted: true });
    assert.equal(readSavedPlaces().home?.name, "Asa Norte");

    const savedWork = saveSavedPlace("work", { name: "Esplanada", lat: -15.798, lng: -47.868, kind: "poi" });
    assert.deepEqual(savedWork, { updated: true, persisted: true });
    assert.equal(readSavedPlaces().work?.name, "Esplanada");

    assert.equal(clearSavedPlace("home"), true);
    assert.equal(readSavedPlaces().home, null);
    assert.equal(readSavedPlaces().work?.name, "Esplanada");
  } finally {
    env.restore();
    resetSavedPlacesCacheForTests();
  }

  const blocked = installMockBrowserStorage({ throwOnSet: true });
  resetSavedPlacesCacheForTests();
  try {
    const res = saveSavedPlace("work", { name: "Escritório", lat: -15.79, lng: -47.88 });
    assert.deepEqual(res, { updated: true, persisted: false });
    assert.equal(readSavedPlaces().work?.name, "Escritório");
  } finally {
    blocked.restore();
    resetSavedPlacesCacheForTests();
  }
});

test("rememberSearch deduplicates and caps recents, and storage events filter by key", () => {
  const env = installMockBrowserStorage();
  try {
    assert.equal(rememberSearch(lineSelection(" 0.110 ")), true);
    assert.equal(rememberSearch(stationSelection(" CTL ", " Central ", " Verde ")), true);
    assert.equal(rememberSearch(lineSelection("0.110")), true);
    const items = recentsStore.read();
    assert.deepEqual(
      items.map((item) => item.id),
      ["line-0.110", "station-CTL"],
    );

    const store = createSelectionStore("key-a", 4);
    let calls = 0;
    const unsub = store.subscribe(() => {
      calls++;
    });
    const unrelated = Object.assign(new Event("storage"), { key: "key-other" });
    const relevant = Object.assign(new Event("storage"), { key: "key-a" });
    globalThis.window.dispatchEvent(unrelated);
    assert.equal(calls, 0);
    globalThis.window.dispatchEvent(relevant);
    assert.equal(calls, 1);
    unsub();
  } finally {
    env.restore();
  }
});
