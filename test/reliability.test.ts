import test from "node:test";
import assert from "node:assert/strict";
import { reliabilityLabel } from "../lib/transport/reliability.ts";

const label = (meanDelaySeconds: number | null, meanHeadwaySeconds: number | null, observedDays = 14) =>
  reliabilityLabel({ meanDelaySeconds, meanHeadwaySeconds, observedDays });

test("usual delay and interval become one sentence", () => {
  assert.equal(label(420, 840), "Neste horário costuma atrasar 7 min e passa a cada 14 min (14 dias observados).");
  assert.equal(label(-130, null, 3), "Neste horário costuma adiantar 2 min (3 dias observados).");
  assert.equal(label(-130, null, 2), null, "dois dias não são um costume");
  assert.equal(label(59, null), "Neste horário costuma ser pontual (14 dias observados).");
  assert.equal(label(null, 600), "Neste horário passa a cada 10 min (14 dias observados).");
  assert.equal(label(null, null), null);
});
