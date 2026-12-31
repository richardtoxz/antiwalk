// What the map shows of a journey: the buses the passenger takes and the place of what they do now.
import { distanceMeters, type LngLat } from "../geo/route-geometry.ts";
import type { JourneyLeg, JourneyOption } from "../transport/journeys.ts";
import { projectVehiclesOntoStops } from "../transport/stop-board.ts";
import type { BusRouteDetailsResponse, BusStop, BusTripDetails, BusVehicle } from "../transport/types.ts";
import type { JourneyMoment } from "./journey-guide.ts";

/** What the passenger does now, as the guide of the journey says it. */
export interface JourneyStage {
  leg: JourneyLeg;
  step: JourneyMoment["step"];
  /** Their bus, or the one they walk to, when the GPS tells which one it is. */
  vehicleId?: string;
}

interface VehicleOnLine extends BusVehicle {
  lineShortName: string;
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

/** The trip a leg is made on. The usual one of its direction may go by other stops, and stands in only when that is not known. */
export function tripOfLeg(route: BusRouteDetailsResponse | undefined, leg: JourneyLeg, directionId = leg.directionId ?? 0): BusTripDetails | null {
  const own = route?.trips.find(({ tripId }) => String(tripId) === String(leg.tripId))?.tripDetails;
  return own ?? route?.directions.find((direction) => direction.directionId === directionId)?.tripDetails ?? null;
}

/**
 * Among the buses of the lines of a journey, those that may be the next one to take: theirs when the GPS
 * says which it is, or the closest still on their way to its stop. One that went by the stop is not theirs.
 * `tripOf` gives the stops and the streets of a leg's line.
 */
export function journeyVehicles<V extends VehicleOnLine>(
  option: JourneyOption,
  stage: JourneyStage | null,
  vehicles: readonly V[],
  tripOf: (leg: JourneyLeg) => { stops: readonly BusStop[]; line: LngLat[] } | null,
  now = Date.now(),
): V[] {
  const leg = option.legs.slice(stage ? option.legs.indexOf(stage.leg) : 0).find(({ mode }) => mode === "bus" || mode === "metro");
  if (leg?.mode !== "bus") return [];
  const ofLine = vehicles.filter(({ lineShortName }) => lineShortName.trim() === leg.line?.trim());
  if (stage?.vehicleId) return ofLine.filter(({ vehicleId }) => String(vehicleId) === stage.vehicleId);
  const trip = tripOf(leg);
  if (stage?.step === "alight" || !trip) return [];
  const board = trip.stops.findIndex(
    ({ stopId }, index) => stopId === leg.from.stopId && trip.stops.slice(index + 1).some((stop) => stop.stopId === leg.to.stopId),
  );
  const coming = projectVehiclesOntoStops(ofLine, trip.stops, trip.line, now)
    .filter(({ nextStopIndex }) => nextStopIndex !== null && nextStopIndex <= board)
    .reverse()
    .flatMap(({ vehicleId }) => ofLine.find((vehicle) => String(vehicle.vehicleId) === vehicleId) ?? []);
  const ofTrip = coming.filter(({ tripId }) => String(tripId) === String(leg.tripId));
  return (ofTrip.length ? ofTrip : coming).slice(0, POSSIBLE_BUSES);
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

/** What the map was last framed for. */
export interface Framing {
  journey: JourneyOption;
  stage: JourneyStage | null;
  cardSnap: string;
  /** Whether it is known where the passenger is. */
  located: boolean;
  /** The places of the current step, or null for the whole route. */
  points: LngLat[] | null;
}

/** Whether the map has to be framed again: once for each change, however many things change with it. */
export function needsFraming(before: Framing | null, after: Framing): boolean {
  return (
    !before ||
    before.journey !== after.journey ||
    before.stage?.leg !== after.stage?.leg ||
    before.stage?.step !== after.stage?.step ||
    before.cardSnap !== after.cardSnap ||
    before.located !== after.located ||
    (after.points !== null && movedInView(before.points ?? [], after.points))
  );
}
