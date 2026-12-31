// "Minha localização" is where the passenger is now: a place taken from the GPS only stands for it for a while.
import { CURRENT_LOCATION, type Place } from "../transport/journeys.ts";

/** How long a position still says where someone is: a bus leaves it behind in little more than this. */
export const HERE_FOR_MS = 30_000;

/** How a search asks where the passenger is. */
export const HERE_REQUEST = { maximumAge: 10_000, timeout: 8_000, goodEnough: 100 };

// Kept beside the place and not in it, so that it never leaves the device with a search.
const takenAt = new WeakMap<Place, number>();

export function placeHere({ lat, lng }: { lat: number; lng: number }, now = Date.now()): Place {
  const place = { name: CURRENT_LOCATION, lat, lng };
  takenAt.set(place, now);
  return place;
}

/** Whether a place means the passenger, but says where they were. */
export function isOldHere(place: Place, now = Date.now()): boolean {
  if (place.name !== CURRENT_LOCATION) return false;
  const age = now - (takenAt.get(place) ?? -Infinity);
  return age < 0 || age > HERE_FOR_MS;
}
