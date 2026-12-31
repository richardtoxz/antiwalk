// Asking the device where it is, without waiting forever nor taking a rough guess when a better one is at hand.

export interface PositionRequest extends PositionOptions {
  timeout: number;
  maximumAge: number;
  /** Farther off than this, in meters, a position the device had kept is worth asking for again. */
  goodEnough?: number;
  /** Nothing is left for the passenger to answer: the device alone is taking its time. */
  granted?: boolean;
}

export type PositionFailure = "denied" | "unavailable";

/** For browsers that never answer, not even with the timeout they were given. */
const NO_ANSWER_MS = 2_000;
const BETTER_FIX_MS = 4_000;
const PERMISSION_DENIED = 1;

export function askPosition(
  geolocation: Pick<Geolocation, "getCurrentPosition">,
  { goodEnough = Infinity, granted = false, ...options }: PositionRequest,
  found: (coords: GeolocationCoordinates) => void,
  failed: (kind: PositionFailure) => void,
): void {
  let settled = false;
  let guard: ReturnType<typeof setTimeout> | undefined;
  const settle = (answer: () => void) => {
    if (settled) return;
    settled = true;
    clearTimeout(guard);
    answer();
  };
  if (granted) guard = setTimeout(() => settle(() => failed("unavailable")), options.timeout + NO_ANSWER_MS);

  geolocation.getCurrentPosition(
    ({ coords }) => {
      if (settled) return;
      if (options.maximumAge === 0 || coords.accuracy <= goodEnough) return settle(() => found(coords));
      // Rough, and maybe only because it was kept from before. Without a better one, it still says where they are.
      const rough = () => settle(() => found(coords));
      clearTimeout(guard);
      guard = setTimeout(rough, BETTER_FIX_MS + NO_ANSWER_MS);
      geolocation.getCurrentPosition((better) => settle(() => found(better.coords)), rough, {
        ...options,
        maximumAge: 0,
        timeout: BETTER_FIX_MS,
      });
    },
    ({ code }) => settle(() => failed(code === PERMISSION_DENIED ? "denied" : "unavailable")),
    options,
  );
}
