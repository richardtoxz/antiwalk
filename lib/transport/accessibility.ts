export interface WheelchairBadgeInfo {
  accessible: boolean;
  label: string;
  ariaLabel: string;
}

/**
 * Strictly normalizes `wheelchairAccessible` from API payloads:
 * - `true` -> `true`
 * - `false` -> `false`
 * - `null`, `undefined`, or any non-boolean -> `null` (unknown is never treated as inaccessible).
 */
export function normalizeWheelchairAccessible(value: unknown): boolean | null {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

export function getWheelchairBadgeInfo(
  value: unknown,
): WheelchairBadgeInfo | null {
  const normalized = normalizeWheelchairAccessible(value);
  if (normalized === true) {
    return {
      accessible: true,
      label: "Acessível",
      ariaLabel: "Veículo acessível para cadeirantes",
    };
  }
  if (normalized === false) {
    return {
      accessible: false,
      label: "Sem acessibilidade",
      ariaLabel: "Veículo sem acessibilidade",
    };
  }
  return null;
}

export function hasKnownAccessibilityInfo(
  items: readonly { wheelchairAccessible?: unknown }[],
): boolean {
  return items.some(
    (item) => normalizeWheelchairAccessible(item.wheelchairAccessible) !== null,
  );
}

export function filterAccessibleArrivals<
  T extends { wheelchairAccessible?: unknown },
>(items: readonly T[], onlyAccessible: boolean): T[] {
  if (!onlyAccessible) return [...items];
  return items.filter(
    (item) => normalizeWheelchairAccessible(item.wheelchairAccessible) === true,
  );
}
