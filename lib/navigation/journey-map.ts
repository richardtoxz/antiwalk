// What the map shows of a journey: the buses the passenger takes and the place of what they do now.
import { distanceMeters, locateOnLine, type LngLat } from "../geo/route-geometry.ts";
import type { JourneyLeg, JourneyOption } from "../transport/journeys.ts";
import type { JourneyMoment } from "./journey-guide.ts";

/** What the passenger does now, as the guide of the journey says it. */
export interface JourneyStage {
  leg: JourneyLeg;
  step: JourneyMoment["step"];
  /** Their bus, when the GPS tells which one it is. */
  vehicleId?: string;
}

interface VehicleOnLine {
  lineShortName: string;
  vehicleId: string | number;
  tripId: string | number;
  lat: number;
  lng: number;
}

/** About as far as the planner walks: from farther, the journey was planned for somewhere else. */
export const NEAR_ROUTE_METERS = 2000;
/** A bus farther than this would leave the stop and the passenger lost in a wide map. */
const BUS_IN_VIEW_METERS = 5000;
/** How many buses to show while it is not known which one comes. */
const POSSIBLE_BUSES = 2;

const at = ({ lng, lat }: { lng: number; lat: number }): LngLat => [lng, lat];

export const isNearPath = (point: LngLat, path: readonly LngLat[]) =>
  path.some((vertex) => distanceMeters(vertex, point) < NEAR_ROUTE_METERS);

/**
 * Among the buses of the lines of a journey, those the passenger is to take. While the next one is
 * not known, the closest still on their way to its stop. `lineOf` gives the streets a leg's line takes.
 */
export function journeyVehicles<V extends VehicleOnLine>(
  option: JourneyOption,
  stage: JourneyStage | null,
  vehicles: readonly V[],
  lineOf: (leg: JourneyLeg) => LngLat[],
): V[] {
  const legs = option.legs.slice(stage ? option.legs.indexOf(stage.leg) : 0).filter(({ mode }) => mode === "bus");
  return legs.flatMap((leg, index) => {
    const ofLine = vehicles.filter(({ lineShortName }) => lineShortName.trim() === leg.line?.trim());
    const known = stage?.leg === leg && stage.vehicleId;
    const own = known ? ofLine.filter(({ vehicleId }) => String(vehicleId) === known) : [];
    if (own.length) return own;
    const ofTrip = ofLine.filter(({ tripId }) => String(tripId) === String(leg.tripId));
    if (ofTrip.length === 1) return ofTrip;
    // On board or for a later bus, a guess would only be one more bus in the way.
    if (index > 0 || (stage?.leg === leg && stage.step === "alight")) return [];
    const line = lineOf(leg);
    const stop = locateOnLine(line, at(leg.from));
    if (!stop) return [];
    return (ofTrip.length ? ofTrip : ofLine)
      .map((vehicle) => ({ vehicle, ahead: stop.along - (locateOnLine(line, at(vehicle))?.along ?? Infinity) }))
      .filter(({ ahead }) => ahead >= 0 && Number.isFinite(ahead))
      .sort((a, b) => a.ahead - b.ahead)
      .slice(0, POSSIBLE_BUSES)
      .map(({ vehicle }) => vehicle);
  });
}

/** The places the map brings together for what the passenger does now. */
export function stagePoints({ leg, step }: JourneyStage, own: LngLat | null, bus: LngLat | null): LngLat[] {
  const target = at(step === "board" ? leg.from : leg.to);
  const ends = [at(leg.from), at(leg.to)];
  const here = own && isNearPath(own, [...leg.path, ...ends]) ? own : null;
  if (step === "board") {
    return [target, here, bus && distanceMeters(bus, target) < BUS_IN_VIEW_METERS ? bus : null].filter((point) => point !== null);
  }
  const from = here ?? (step === "alight" ? bus : null);
  return from ? [target, from] : [...ends, ...leg.path];
}

/** Whether what the map shows moved enough to be framed again, and not at each reading of the GPS. */
export function movedInView(before: readonly LngLat[], after: readonly LngLat[]): boolean {
  if (before.length !== after.length) return true;
  const span = Math.max(...after.map((point) => distanceMeters(after[0], point)));
  return after.some((point, index) => distanceMeters(before[index], point) > Math.max(25, span * 0.1));
}
