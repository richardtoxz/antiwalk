// How much of a walk is left, from where the passenger is.
import { distanceMeters, locateOnLine, type LngLat } from "../geo/route-geometry.ts";
import type { JourneyLeg } from "../transport/journeys.ts";

/** Close enough to the end of a walk for the GPS of a phone to say it is over. */
export const WALK_ARRIVED_METERS = 25;
const ON_PATH_METERS = 60;
// The streets make a walk longer than the straight line. The server estimates it the same way.
const STREETS_FACTOR = 1.3;
const STEP_METERS = 10;

export function walkMetersLeft(leg: JourneyLeg, position: { lat: number; lng: number }): number {
  const here: LngLat = [position.lng, position.lat];
  const straight = distanceMeters(here, [leg.to.lng, leg.to.lat]);
  if (straight <= WALK_ARRIVED_METERS) return Math.round(straight);
  const round = (meters: number) => Math.max(WALK_ARRIVED_METERS + 5, Math.round(meters / STEP_METERS) * STEP_METERS);
  const length = leg.path.slice(1).reduce((sum, point, i) => sum + distanceMeters(leg.path[i], point), 0);
  const place = locateOnLine(leg.path, here);
  if (place && length > 0 && place.distance <= ON_PATH_METERS) {
    // An approximate path is a straight line, shorter than the distance the server gives.
    return round(Math.max(straight, (1 - place.along / length) * (leg.distanceMeters ?? length)));
  }
  return round(straight * STREETS_FACTOR);
}
