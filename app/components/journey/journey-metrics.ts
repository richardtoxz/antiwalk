import type {
  JourneyLeg,
  JourneyOption,
  Place,
} from "../../../lib/transport/journeys.ts";
import {
  formatDistanceMeters,
  formatDurationMinutes,
  formatFareBRL,
  getOptionBikeMeters,
  getOptionDepartureAt,
  getOptionTravelMinutes,
  getTransferForLegIndex,
  minutesBetween,
  summarizeJourneyFare,
  type JourneyFareSummary,
} from "../../../lib/navigation/journey-fare.ts";
import {
  METRO_STATIONS,
  METRO_STATIONS_MAP,
  getLogicalActiveRoute,
} from "../../../lib/transport/metro-catalog.ts";

export {
  formatDistanceMeters,
  formatDurationMinutes,
  formatFareBRL,
  getOptionBikeMeters,
  getOptionDepartureAt,
  getOptionTravelMinutes,
  getTransferForLegIndex,
  summarizeJourneyFare,
  type JourneyFareSummary,
};

export type JourneySortMode =
  | "recommended"
  | "fastest"
  | "least-walk"
  | "fewest-transfers";

export type JourneyBadgeKind =
  | "fastest"
  | "least-walk"
  | "direct"
  | "fewest-transfers";

export interface JourneyBadge {
  kind: JourneyBadgeKind;
  label: string;
}

export type MetroBranch = "ceilandia" | "samambaia" | "common";

export interface LegProportion {
  legIndex: number;
  mode: JourneyLeg["mode"];
  label: string;
  durationMinutes: number;
  percent: number;
  color: string;
  metroBranch?: MetroBranch;
  stopsCount: number | null;
}

export const DEFAULT_BUS_LEG_COLOR = "#F5A300";
export const METRO_CEILANDIA_COLOR = "#ff6b09";
export const METRO_SAMAMBAIA_COLOR = "#00b074";
export const METRO_COMMON_COLOR = "#007A5E";
export const BIKE_LEG_COLOR = "#0f766e";
export const WALK_LEG_COLOR = "var(--muted-foreground)";

const MIN_SEGMENT_PERCENT = 10;
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC_COLOR_RE = /^(?:rgba?|hsla?)\(\s*[\d.%+\-,\s/]+\)$/i;

type ExtendedJourneyLeg = JourneyLeg & {
  color?: string | null;
  stopCount?: number;
  stopsCount?: number;
  intermediateStops?: number;
  stops?: unknown[];
};

const CEILANDIA_ACTIVE_ROUTE = getLogicalActiveRoute("Ceilândia");
const SAMAMBAIA_ACTIVE_ROUTE = getLogicalActiveRoute("Samambaia");

function normalizeName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/^estacao\s+/, "")
    .trim();
}

const STATION_CODE_BY_NAME = new Map<string, string>(
  METRO_STATIONS.map((station) => [normalizeName(station.name), station.code]),
);

function resolveMetroStationCode(place: Place | undefined): string | null {
  if (!place) return null;
  if (place.stationCode && Object.hasOwn(METRO_STATIONS_MAP, place.stationCode)) {
    return place.stationCode;
  }
  const byName = STATION_CODE_BY_NAME.get(normalizeName(place.name));
  return byName ?? null;
}

export function resolveMetroBranch(leg: JourneyLeg): MetroBranch {
  const fromCode = resolveMetroStationCode(leg.from);
  const toCode = resolveMetroStationCode(leg.to);

  for (const code of [fromCode, toCode]) {
    if (!code) continue;
    const linha = METRO_STATIONS_MAP[code]?.linha;
    if (linha === "Ceilândia") return "ceilandia";
    if (linha === "Samambaia") return "samambaia";
  }

  const hint = normalizeName(`${leg.line ?? ""} ${leg.headsign ?? ""}`);
  if (hint.includes("ceil") || hint.includes("laranja")) return "ceilandia";
  if (hint.includes("samam") || hint.includes("verde")) return "samambaia";
  return "common";
}

function sanitizeLegColor(color: string | null | undefined): string | null {
  const trimmed = typeof color === "string" ? color.trim() : "";
  if (!trimmed || trimmed.toLowerCase() === "transparent") return null;
  if (HEX_COLOR_RE.test(trimmed) || FUNC_COLOR_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function resolveLegColor(leg: JourneyLeg): {
  color: string;
  metroBranch?: MetroBranch;
} {
  if (leg.mode === "walk") {
    return { color: WALK_LEG_COLOR };
  }
  if (leg.mode === "bike") {
    return { color: BIKE_LEG_COLOR };
  }
  if (leg.mode === "metro") {
    const branch = resolveMetroBranch(leg);
    const color =
      branch === "ceilandia"
        ? METRO_CEILANDIA_COLOR
        : branch === "samambaia"
          ? METRO_SAMAMBAIA_COLOR
          : METRO_COMMON_COLOR;
    return { color, metroBranch: branch };
  }
  const explicit = sanitizeLegColor((leg as ExtendedJourneyLeg).color);
  return { color: explicit ?? DEFAULT_BUS_LEG_COLOR };
}

/** Exact stop count when available from API fields or Brasília Metro catalog; null otherwise. */
export function getLegStopsCount(leg: JourneyLeg): number | null {
  if (leg.mode === "walk" || leg.mode === "bike") return null;

  const extended = leg as ExtendedJourneyLeg;
  const directCount =
    extended.stopsCount ?? extended.stopCount ?? extended.intermediateStops;
  if (typeof directCount === "number" && Number.isFinite(directCount) && directCount > 0) {
    return Math.round(directCount);
  }
  if (Array.isArray(extended.stops) && extended.stops.length >= 2) {
    return extended.stops.length - 1;
  }

  if (leg.mode === "metro") {
    const fromCode = resolveMetroStationCode(leg.from);
    const toCode = resolveMetroStationCode(leg.to);
    if (!fromCode || !toCode || fromCode === toCode) return null;

    for (const route of [CEILANDIA_ACTIVE_ROUTE, SAMAMBAIA_ACTIVE_ROUTE]) {
      const fromIdx = route.indexOf(fromCode);
      const toIdx = route.indexOf(toCode);
      if (fromIdx !== -1 && toIdx !== -1) {
        return Math.abs(toIdx - fromIdx);
      }
    }
  }

  return null;
}

/** Leg duration in minutes, at least 1, as the times shown beside it say. */
export function getLegDurationMinutes(leg: JourneyLeg): number {
  const start = Date.parse(leg.departureAt);
  const end = Date.parse(leg.arrivalAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.max(1, minutesBetween(start, end));
  }
  if (
    leg.mode === "walk" &&
    typeof leg.distanceMeters === "number" &&
    Number.isFinite(leg.distanceMeters) &&
    leg.distanceMeters > 0
  ) {
    return Math.max(1, Math.round(leg.distanceMeters / 80));
  }
  if (
    leg.mode === "bike" &&
    typeof leg.distanceMeters === "number" &&
    Number.isFinite(leg.distanceMeters) &&
    leg.distanceMeters > 0
  ) {
    return Math.max(1, Math.round(leg.distanceMeters / 250 + 2));
  }
  return 1;
}

function getLegWeight(leg: JourneyLeg): number {
  const start = Date.parse(leg.departureAt);
  const end = Date.parse(leg.arrivalAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.max(0.5, (end - start) / 60_000);
  }
  if (
    leg.mode === "walk" &&
    typeof leg.distanceMeters === "number" &&
    Number.isFinite(leg.distanceMeters) &&
    leg.distanceMeters > 0
  ) {
    return Math.max(0.5, leg.distanceMeters / 80);
  }
  if (
    leg.mode === "bike" &&
    typeof leg.distanceMeters === "number" &&
    Number.isFinite(leg.distanceMeters) &&
    leg.distanceMeters > 0
  ) {
    return Math.max(0.5, leg.distanceMeters / 250 + 2);
  }
  return 1;
}

function legShortLabel(leg: JourneyLeg): string {
  if (leg.mode === "walk") {
    return leg.distanceMeters != null ? `${leg.distanceMeters} m a pé` : "A pé";
  }
  if (leg.mode === "bike") {
    return leg.distanceMeters != null
      ? `${formatDistanceMeters(leg.distanceMeters)} de bike`
      : leg.provider || "Bike Brasília";
  }
  if (leg.mode === "metro") {
    return "Metrô";
  }
  return leg.line ? `Linha ${leg.line}` : "Ônibus";
}

/**
 * Computes exact integer percentage proportions (summing strictly to 100) for each leg,
 * guaranteeing a readable minimum width per segment for multimodal timeline comparison bars.
 */
export function computeLegProportions(option: JourneyOption): LegProportion[] {
  const legs = option.legs;
  const count = legs.length;
  if (count === 0) return [];

  if (count === 1) {
    const leg = legs[0];
    const visual = resolveLegColor(leg);
    return [
      {
        legIndex: 0,
        mode: leg.mode,
        label: legShortLabel(leg),
        durationMinutes: getLegDurationMinutes(leg),
        percent: 100,
        color: visual.color,
        metroBranch: visual.metroBranch,
        stopsCount: getLegStopsCount(leg),
      },
    ];
  }

  const minPercent = Math.min(MIN_SEGMENT_PERCENT, Math.floor(100 / count));
  const pool = 100 - minPercent * count;
  const weights = legs.map(getLegWeight);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || count;

  const rawExtras = weights.map((w) => (w / totalWeight) * pool);
  const floored = rawExtras.map((extra) => Math.floor(extra));
  let leftover = pool - floored.reduce((acc, val) => acc + val, 0);

  const rankedIndices = legs
    .map((_, index) => ({
      index,
      remainder: rawExtras[index] - floored[index],
      weight: weights[index],
    }))
    .sort(
      (a, b) =>
        b.remainder - a.remainder || b.weight - a.weight || a.index - b.index,
    );

  const bonuses = new Array<number>(count).fill(0);
  for (let i = 0; i < rankedIndices.length && leftover > 0; i += 1) {
    bonuses[rankedIndices[i].index] = 1;
    leftover -= 1;
  }

  return legs.map((leg, index) => {
    const visual = resolveLegColor(leg);
    return {
      legIndex: index,
      mode: leg.mode,
      label: legShortLabel(leg),
      durationMinutes: getLegDurationMinutes(leg),
      percent: minPercent + floored[index] + bonuses[index],
      color: visual.color,
      metroBranch: visual.metroBranch,
      stopsCount: getLegStopsCount(leg),
    };
  });
}

/** Balanced Citymapper/SBB recommendation score (lower is better). */
export function recommendedScore(option: JourneyOption): number {
  return (
    option.durationMinutes +
    option.transfers * 5 +
    option.walkMeters / 200 +
    // Each one can be missed, and what follows it is then lost too.
    option.legs.filter((leg) => leg.tightConnection).length * 5
  );
}

/** Pure sorting without mutating the input array. */
export function sortJourneyOptions(
  options: readonly JourneyOption[],
  mode: JourneySortMode,
): JourneyOption[] {
  const indexed = options.map((option, index) => ({ option, index }));

  indexed.sort((a, b) => {
    const x = a.option;
    const y = b.option;

    if (mode === "fastest") {
      return (
        x.durationMinutes - y.durationMinutes ||
        Date.parse(x.arrivalAt) - Date.parse(y.arrivalAt) ||
        x.transfers - y.transfers ||
        x.walkMeters - y.walkMeters ||
        a.index - b.index
      );
    }

    if (mode === "least-walk") {
      return (
        x.walkMeters - y.walkMeters ||
        x.durationMinutes - y.durationMinutes ||
        x.transfers - y.transfers ||
        a.index - b.index
      );
    }

    if (mode === "fewest-transfers") {
      return (
        x.transfers - y.transfers ||
        x.durationMinutes - y.durationMinutes ||
        x.walkMeters - y.walkMeters ||
        a.index - b.index
      );
    }

    return (
      recommendedScore(x) - recommendedScore(y) ||
      x.durationMinutes - y.durationMinutes ||
      x.transfers - y.transfers ||
      x.walkMeters - y.walkMeters ||
      a.index - b.index
    );
  });

  return indexed.map((entry) => entry.option);
}

/**
 * Computes comparative badges ("Mais rápida", "Direto" / "Menos trocas", "Menos caminhada")
 * grounded strictly in the real options returned by the API.
 */
export function computeJourneyBadges(
  options: readonly JourneyOption[],
): Record<string, JourneyBadge[]> {
  const result: Record<string, JourneyBadge[]> = {};
  if (options.length === 0) return result;

  for (const option of options) {
    result[option.id] = [];
  }

  const fastestWinner = sortJourneyOptions(options, "fastest")[0];
  if (fastestWinner) {
    // The first to arrive can take longer than one that leaves later.
    const shortest = Math.min(...options.map(getOptionTravelMinutes));
    result[fastestWinner.id].push({
      kind: "fastest",
      label:
        getOptionTravelMinutes(fastestWinner) === shortest
          ? "Mais rápida"
          : "Chega antes",
    });
  }

  let minTransfers = Infinity;
  let maxTransfers = -Infinity;
  let minWalk = Infinity;
  let maxWalk = -Infinity;

  for (const option of options) {
    if (option.transfers < minTransfers) minTransfers = option.transfers;
    if (option.transfers > maxTransfers) maxTransfers = option.transfers;
    if (option.walkMeters < minWalk) minWalk = option.walkMeters;
    if (option.walkMeters > maxWalk) maxWalk = option.walkMeters;
  }

  const hasDirectOption = options.some(
    (option) =>
      option.transfers === 0 &&
      option.legs.some((leg) => leg.mode === "bus" || leg.mode === "metro"),
  );

  if (hasDirectOption) {
    for (const option of options) {
      if (
        option.transfers === 0 &&
        option.legs.some((leg) => leg.mode === "bus" || leg.mode === "metro")
      ) {
        result[option.id].push({ kind: "direct", label: "Direto" });
      }
    }
  } else if (options.length >= 2 && minTransfers < maxTransfers) {
    const fewestTransfersWinner = sortJourneyOptions(
      options,
      "fewest-transfers",
    )[0];
    if (fewestTransfersWinner) {
      result[fewestTransfersWinner.id].push({
        kind: "fewest-transfers",
        label: "Menos trocas",
      });
    }
  }

  if (options.length >= 2 && minWalk < maxWalk) {
    const leastWalkWinner = sortJourneyOptions(options, "least-walk")[0];
    if (leastWalkWinner) {
      result[leastWalkWinner.id].push({
        kind: "least-walk",
        label: "Menos caminhada",
      });
    }
  }

  return result;
}

export function formatTransferCount(count: number): string {
  if (count <= 0) return "Sem trocas";
  if (count === 1) return "1 troca";
  return `${count} trocas`;
}
