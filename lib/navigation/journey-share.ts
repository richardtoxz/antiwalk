// Clean pt-BR formatting and Web Share / Clipboard sharing for planned journey itineraries.
import { CURRENT_LOCATION, localTime, type JourneyLeg, type JourneyOption } from "../transport/journeys.ts";
import {
  formatDistanceMeters,
  formatDurationMinutes,
  getOptionBikeMeters,
  getOptionTravelMinutes,
  summarizeJourneyFare,
} from "./journey-fare.ts";
import { writePlanLink } from "./share-link.ts";

export type ShareJourneyResult = "shared" | "copied" | "cancelled" | "failed";

function formatTransfers(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "sem trocas";
  if (count === 1) return "1 troca";
  return `${Math.round(count)} trocas`;
}

function formatLegLine(leg: JourneyLeg, index: number): string {
  const num = index + 1;
  const fromName = leg.from.name.trim();
  const toName = leg.to.name.trim();
  const dep = localTime(leg.departureAt);
  const arr = localTime(leg.arrivalAt);
  const timeRange =
    dep !== "--:--" && arr !== "--:--"
      ? ` (${dep}–${arr})`
      : dep !== "--:--"
        ? ` (saída ${dep})`
        : "";

  if (leg.mode === "walk") {
    const distance =
      typeof leg.distanceMeters === "number" && Number.isFinite(leg.distanceMeters) && leg.distanceMeters > 0
        ? ` ${Math.round(leg.distanceMeters)} m`
        : "";
    return `${num}. Caminhar${distance}: ${fromName} → ${toName}`;
  }

  if (leg.mode === "bike") {
    const provider = leg.provider?.trim() || "Bike Brasília";
    const distance =
      typeof leg.distanceMeters === "number" && Number.isFinite(leg.distanceMeters) && leg.distanceMeters > 0
        ? ` (${formatDistanceMeters(leg.distanceMeters)})`
        : "";
    return `${num}. ${provider}${distance}: ${fromName} → ${toName}${timeRange}`;
  }

  if (leg.mode === "metro") {
    const linePart = leg.line?.trim() ? ` ${leg.line.trim()}` : "";
    const headsignPart = leg.headsign?.trim() ? ` (sentido ${leg.headsign.trim()})` : "";
    const estimatedNote = leg.source === "estimated" ? " · grade estimada" : "";
    return `${num}. Metrô${linePart}${headsignPart}: ${fromName} → ${toName}${timeRange}${estimatedNote}`;
  }

  const linePart = leg.line?.trim() ? ` linha ${leg.line.trim()}` : "";
  const headsignPart = leg.headsign?.trim() ? ` (sentido ${leg.headsign.trim()})` : "";
  return `${num}. Ônibus${linePart}${headsignPart}: ${fromName} → ${toName}${timeRange}`;
}

export function formatJourneyShareText(
  option: JourneyOption,
  originName?: string,
  destinationName?: string,
): string {
  const resolvedOrigin = originName?.trim() || option.legs[0]?.from.name?.trim() || "";
  const resolvedDestination =
    destinationName?.trim() || option.legs[option.legs.length - 1]?.to.name?.trim() || "";

  const header = !resolvedOrigin || !resolvedDestination
    ? "Rota no Antiwalk"
    : resolvedOrigin === CURRENT_LOCATION
      ? `Rota no Antiwalk até ${resolvedDestination}`
      : `Rota no Antiwalk: ${resolvedOrigin} → ${resolvedDestination}`;

  const summaryParts: string[] = [formatDurationMinutes(getOptionTravelMinutes(option))];
  const arrivalClock = localTime(option.arrivalAt);
  if (arrivalClock !== "--:--") {
    summaryParts.push(`chegada prevista às ${arrivalClock}`);
  }
  summaryParts.push(formatTransfers(option.transfers));

  const bikeMeters = getOptionBikeMeters(option);
  if (bikeMeters > 0) {
    summaryParts.push(`${formatDistanceMeters(bikeMeters)} de bike`);
  }

  const fareSummary = summarizeJourneyFare(option);
  if (fareSummary.vaiDeGraca && option.baseFare === 0) {
    summaryParts.push(
      fareSummary.formattedSavings
        ? `Vai de Graça (grátis, economia de ${fareSummary.formattedSavings})`
        : "Vai de Graça (grátis)",
    );
  } else if (fareSummary.formattedFare) {
    const baseLabel = fareSummary.integrated
      ? `tarifa integrada ${fareSummary.formattedFare}`
      : `tarifa ${fareSummary.formattedFare}`;
    const extras: string[] = [];
    if (fareSummary.formattedSavings) {
      extras.push(`economia de ${fareSummary.formattedSavings}`);
    }
    if (fareSummary.vaiDeGraca) {
      extras.push("inclui Vai de Graça");
    }
    summaryParts.push(
      extras.length > 0 ? `${baseLabel} (${extras.join(", ")})` : baseLabel,
    );
  } else if (fareSummary.vaiDeGraca) {
    summaryParts.push("inclui Vai de Graça");
  }

  if (fareSummary.integrationAreas.length > 0) {
    summaryParts.push(`integração em ${fareSummary.integrationAreas.join(", ")}`);
  }

  if (fareSummary.bikeRentalExcluded) {
    summaryParts.push("aluguel do Bike Brasília à parte");
  }

  const lines = [header, summaryParts.join(" · ")];
  if (option.legs.length > 0) {
    lines.push(...option.legs.map((leg, index) => formatLegLine(leg, index)));
  }

  return lines.join("\n");
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export async function shareJourneySummary(text: string): Promise<ShareJourneyResult> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Rota no Antiwalk", text });
      return "shared";
    } catch (error) {
      if (isAbortError(error)) {
        return "cancelled";
      }
      // Fall through to clipboard on unsupported/disallowed errors.
    }
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.clipboard?.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      return "copied";
    }
  } catch {
    // Clipboard unavailable or blocked.
  }

  return "failed";
}

export function shareJourneyOption(
  option: JourneyOption,
  originName?: string,
  destinationName?: string,
): Promise<ShareJourneyResult> {
  const text = formatJourneyShareText(option, originName, destinationName);
  const from = option.legs[0]?.from;
  const to = option.legs.at(-1)?.to;
  if (!from || !to) return shareJourneySummary(text);
  const link = writePlanLink(
    { ...from, name: originName?.trim() || from.name },
    { ...to, name: destinationName?.trim() || to.name },
  );
  return shareJourneySummary(`${text}\n\nAbrir no Antiwalk: ${window.location.origin}/${link}`);
}
