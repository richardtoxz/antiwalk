// Asking the device where it is, without waiting forever nor taking a rough guess when a better one is at hand.

export interface PositionRequest extends PositionOptions {
  timeout: number;
  maximumAge: number;
  /** Farther off than this, in meters, a position the device had kept is worth asking for again. */
  goodEnough?: number;
  /** The browser is asking the passenger for permission: the time they take to answer does not count. */
  asking?: () => boolean;
}

export type PositionFailure = "denied" | "unavailable";

/** For browsers that never answer, not even with the timeout they were given. */
const NO_ANSWER_MS = 2_000;
const CHECK_MS = 1_000;
const BETTER_FIX_MS = 4_000;
const PERMISSION_DENIED = 1;

export function askPosition(
  geolocation: Pick<Geolocation, "getCurrentPosition">,
  { goodEnough = Infinity, asking = () => false, ...options }: PositionRequest,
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
  let waited = 0;
  const wait = () => {
    guard = setTimeout(() => {
      waited = asking() ? 0 : waited + CHECK_MS;
      if (waited < options.timeout + NO_ANSWER_MS) wait();
      else settle(() => failed("unavailable"));
    }, CHECK_MS);
  };
  wait();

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
