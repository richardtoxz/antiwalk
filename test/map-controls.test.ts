import assert from "node:assert/strict";
import test from "node:test";
import { GeolocateControl } from "maplibre-gl";
import { LocateControl } from "../app/components/shell/locate-control.ts";
import { mapRoom } from "../app/components/shell/useMapControls.ts";

test("the buttons of the map only show where they fit between the bar at the top and the card", () => {
  // At 393x658: the card of a route at the middle, that of a line, and either all the way up.
  assert.deepEqual([334, 182, 38, 16].map(mapRoom), ["all", "all", "none", "none"]);
  // The card of a line on a small phone, with the bar of the browser open.
  assert.equal(mapRoom(130), "tight");
});

test("the location button only goes back to a position that still says where the passenger is", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const calls = t.mock.method(GeolocateControl.prototype, "trigger", () => true).mock;
  const press = (state: LocateControl["_watchState"], age: number, dated = Date.now()) => {
    const control = new LocateControl({ trackUserLocation: true });
    control.fire("geolocate", { timestamp: dated });
    t.mock.timers.tick(age);
    control._watchState = state;
    const before = calls.callCount();
    control.trigger();
    return calls.callCount() - before;
  };
  assert.equal(press("BACKGROUND", 20_000), 1);
  assert.equal(press("BACKGROUND", 40_000), 2, "turned off and on again, to ask for a new one");
  assert.equal(press("BACKGROUND", 10_000, Date.now() - 25_000), 2, "it was already old when it came");
  assert.equal(press("BACKGROUND", 40_000, Date.now() * 1000), 2, "dated in another unit");
  assert.equal(press("ACTIVE_LOCK", 40_000), 1, "following it, the button still turns it off");
});
