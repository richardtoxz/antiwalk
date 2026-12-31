import assert from "node:assert/strict";
import test from "node:test";
import { mapRoom } from "../app/components/shell/useMapControls.ts";

test("the buttons of the map only show where they fit between the bar at the top and the card", () => {
  // At 393x658: the card of a route at the middle, that of a line, and either all the way up.
  assert.deepEqual([334, 182, 38, 16].map(mapRoom), ["all", "all", "none", "none"]);
  // The card of a line on a small phone, with the bar of the browser open.
  assert.equal(mapRoom(130), "tight");
});
