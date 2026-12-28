import type {
  JourneyFareTransfer,
  JourneyOption,
} from "../transport/journeys.ts";

export interface JourneyFareSummary {
  /** Formatted fare (e.g. "R$ 5,50" or "Grátis"), or null when unknown or walk-only. */
  formattedFare: string | null;
  /** Formatted full unintegrated/non-exempt fare when savings > 0. */
  formattedFullFare: string | null;
  /** Formatted savings amount when savings > 0. */
  formattedSavings: string | null;
  /** True when time-based Cartão Mobilidade integration applies to at least one transfer. */
  integrated: boolean;
  /** True when DF Vai de Graça applies (freeBoardings > 0, or a transit journey with baseFare === 0). */
  vaiDeGraca: boolean;
  /** Count of free transit boardings under Vai de Graça. */
  freeBoardings: number;
  /** True when the estimate assumes Cartão Mobilidade payment. */
  usesMobilidadeCard: boolean;
  /** True when Bike Brasília is used and its rental is excluded from transit fares. */
  bikeRentalExcluded: boolean;
  /** Deduplicated names of DFTrans physical integration areas on transfers. */
  integrationAreas: string[];
}

export function formatFareBRL(fare: number | null): string | null {
  if (fare === null || !Number.isFinite(fare) || fare < 0) return null;
  return `R$ ${fare.toFixed(2).replace(".", ",")}`;
}

export function formatDistanceMeters(meters: number): string {
  const safe = Number.isFinite(meters) ? Math.max(0, Math.round(meters)) : 0;
  if (safe < 1000) return `${safe} m`;
  const km = safe / 1000;
  const formatted = km.toFixed(1).replace(".", ",");
  return formatted.endsWith(",0") ? `${Math.round(km)} km` : `${formatted} km`;
}

export function formatDurationMinutes(minutes: number): string {
  const safe = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  if (safe < 60) return `${safe} min`;
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

export function getOptionDepartureAt(option: JourneyOption): string | null {
  if (
    typeof option.departureAt === "string" &&
    Number.isFinite(Date.parse(option.departureAt))
  ) {
    return option.departureAt;
  }
  const legDeparture = option.legs[0]?.departureAt;
  if (
    typeof legDeparture === "string" &&
    Number.isFinite(Date.parse(legDeparture))
  ) {
    return legDeparture;
  }
  return null;
}

/** Minutes between two times as a clock without seconds shows them. */
export const minutesBetween = (from: number, to: number) => Math.floor(to / 60_000) - Math.floor(from / 60_000);

/** Minutes from leaving to arriving. durationMinutes also counts the wait before leaving. */
export function getOptionTravelMinutes(option: JourneyOption): number {
  const departure = getOptionDepartureAt(option);
  const minutes = departure
    ? minutesBetween(Date.parse(departure), Date.parse(option.arrivalAt))
    : NaN;
  return minutes >= 0 ? minutes : option.durationMinutes;
}

export function getOptionBikeMeters(option: JourneyOption): number {
  if (
    typeof option.bikeMeters === "number" &&
    Number.isFinite(option.bikeMeters) &&
    option.bikeMeters > 0
  ) {
    return Math.round(option.bikeMeters);
  }
  return Math.round(
    option.legs.reduce(
      (sum, leg) =>
        sum +
        (leg.mode === "bike" &&
        typeof leg.distanceMeters === "number" &&
        Number.isFinite(leg.distanceMeters) &&
        leg.distanceMeters > 0
          ? leg.distanceMeters
          : 0),
      0,
    ),
  );
}

/**
 * Returns the transfer record from `option.fareDetails.transfers` corresponding
 * to boarding the transit leg at `legIndex` (i.e. transfer between previous
 * bus/metro leg and this bus/metro leg), or null if none applies.
 */
export function getTransferForLegIndex(
  option: JourneyOption,
  legIndex: number,
): JourneyFareTransfer | null {
  const transfers = option.fareDetails?.transfers;
  if (!Array.isArray(transfers) || transfers.length === 0) return null;
  const leg = option.legs[legIndex];
  if (!leg || (leg.mode !== "bus" && leg.mode !== "metro")) return null;

  let transitRideOrdinal = -1;
  for (let i = 0; i <= legIndex; i += 1) {
    const mode = option.legs[i]?.mode;
    if (mode === "bus" || mode === "metro") {
      transitRideOrdinal += 1;
    }
  }
  if (transitRideOrdinal <= 0) return null;
  return transfers[transitRideOrdinal - 1] ?? null;
}

export function summarizeJourneyFare(
  option: JourneyOption,
): JourneyFareSummary {
  const details = option.fareDetails;
  const hasTransitLeg = option.legs.some(
    (leg) => leg.mode === "bus" || leg.mode === "metro",
  );
  const freeBoardings =
    typeof details?.freeBoardings === "number" &&
    Number.isFinite(details.freeBoardings) &&
    details.freeBoardings > 0
      ? Math.round(details.freeBoardings)
      : 0;
  const isZeroFare =
    option.baseFare !== null &&
    Number.isFinite(option.baseFare) &&
    option.baseFare === 0;
  const vaiDeGraca = freeBoardings > 0 || (isZeroFare && hasTransitLeg);
  const integrated = Boolean(details?.integrated);
  const usesMobilidadeCard = details?.payment === "mobilidade";
  const bikeRentalExcluded =
    Boolean(details?.bikeRentalExcluded) ||
    option.legs.some((leg) => leg.mode === "bike");

  let formattedFare: string | null = null;
  if (vaiDeGraca && isZeroFare) {
    formattedFare = "Grátis";
  } else if (hasTransitLeg || (option.baseFare !== null && option.baseFare > 0)) {
    formattedFare = formatFareBRL(option.baseFare);
  }

  const hasSavings =
    typeof details?.savings === "number" &&
    Number.isFinite(details.savings) &&
    details.savings > 0;
  const formattedSavings = hasSavings ? formatFareBRL(details!.savings) : null;
  const formattedFullFare =
    hasSavings &&
    typeof details?.fullFare === "number" &&
    Number.isFinite(details.fullFare) &&
    details.fullFare > 0
      ? formatFareBRL(details.fullFare)
      : null;

  const integrationAreas: string[] = [];
  if (Array.isArray(details?.transfers)) {
    for (const transfer of details.transfers) {
      const areaName = transfer.area?.name?.trim();
      if (areaName && !integrationAreas.includes(areaName)) {
        integrationAreas.push(areaName);
      }
    }
  }

  return {
    formattedFare,
    formattedFullFare,
    formattedSavings,
    integrated,
    vaiDeGraca,
    freeBoardings,
    usesMobilidadeCard,
    bikeRentalExcluded,
    integrationAreas,
  };
}
