import assert from "node:assert/strict";
import test from "node:test";
import { askPosition } from "../lib/geo/current-position.ts";
import { isOldHere, placeHere } from "../lib/navigation/here.ts";
import { readPlanLink, writePlanLink } from "../lib/navigation/share-link.ts";
import { CURRENT_LOCATION } from "../lib/transport/journeys.ts";

const NOW = 1_800_000_000_000;

test("where the passenger is stands for them only for a while, and a chosen place always does", () => {
  const here = placeHere({ lat: -15.8, lng: -47.9 }, NOW);
  assert.equal(isOldHere(here, NOW + 20_000), false);
  assert.equal(isOldHere(here, NOW + 40_000), true);
  assert.equal(isOldHere({ name: CURRENT_LOCATION, lat: -15.8, lng: -47.9 }, NOW), true, "nobody knows from when");
  assert.equal(isOldHere({ name: "Casa", lat: -15.8, lng: -47.9 }, NOW + 86_400_000), false);
  assert.deepEqual(Object.keys(here).sort(), ["lat", "lng", "name"], "the search sends nothing else");
});

test("a link keeps the places of who made it", () => {
  const casa = { name: "Casa", lat: -15.8, lng: -47.9 };
  const link = readPlanLink(writePlanLink(casa, placeHere({ lat: -15.7, lng: -47.8 })))!;
  assert.deepEqual([link.from?.name, isOldHere(link.from!)], ["Casa", false]);
  assert.deepEqual([link.goTo.lat, isOldHere(link.goTo)], [-15.7, false], "not where whoever opens it is");
});

type Fix = { accuracy: number } | { code: number };
/** Answers each request with the next of `fixes`; without one, it never does. */
function device(...fixes: Fix[]) {
  const asked: PositionOptions[] = [];
  return {
    asked,
    getCurrentPosition(ok: PositionCallback, fail?: PositionErrorCallback | null, options?: PositionOptions) {
      asked.push(options!);
      const fix = fixes.shift();
      if (!fix) return;
      if ("code" in fix) fail?.(fix as GeolocationPositionError);
      else ok({ coords: fix } as GeolocationPosition);
    },
  };
}
const ask = (geolocation: ReturnType<typeof device>, asking = () => false) => {
  const answers: (number | string)[] = [];
  askPosition(geolocation, { timeout: 8_000, maximumAge: 10_000, goodEnough: 100, asking }, ({ accuracy }) => answers.push(accuracy), (kind) => answers.push(kind));
  return answers;
};

test("a good position is used at once, and a rough one only when no better comes", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const good = device({ accuracy: 12 });
  assert.deepEqual([ask(good), good.asked.length], [[12], 1]);

  const rough = device({ accuracy: 900 }, { accuracy: 15 });
  assert.deepEqual(ask(rough), [15]);
  assert.equal(rough.asked[1].maximumAge, 0);

  assert.deepEqual(ask(device({ accuracy: 900 }, { code: 3 })), [900]);
  const stuck = ask(device({ accuracy: 900 }));
  t.mock.timers.tick(6_000);
  assert.deepEqual(stuck, [900]);
});

test("not knowing where the passenger is ends in an answer, but gives them time to allow it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seconds = (count: number) => {
    for (let second = 0; second < count; second++) t.mock.timers.tick(1_000);
  };
  assert.deepEqual(ask(device({ code: 1 })), ["denied"]);
  assert.deepEqual(ask(device({ code: 3 })), ["unavailable"]);
  const silent = ask(device());
  let open = true;
  const asked = ask(device(), () => open);
  seconds(10);
  assert.deepEqual([silent, asked], [["unavailable"], []]);
  seconds(50);
  open = false;
  seconds(9);
  assert.deepEqual(asked, [], "from the answer on, the device has all its time");
  seconds(1);
  assert.deepEqual(asked, ["unavailable"]);
});
