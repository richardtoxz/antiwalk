// Clean pt-BR formatting and Web Share / Clipboard sharing for planned journey itineraries.
import { localTime, type JourneyLeg, type JourneyOption } from "../transport/journeys.ts";

export type ShareJourneyResult = "shared" | "copied" | "cancelled" | "failed";

function formatDuration(minutes: number): string {
  const safe = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  if (safe < 60) return `${safe} min`;
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

function formatTransfers(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "sem trocas";
  if (count === 1) return "1 troca";
  return `${Math.round(count)} trocas`;
}

function formatFare(fare: number | null): string | null {
  if (fare === null || !Number.isFinite(fare) || fare < 0) return null;
  return `R$ ${fare.toFixed(2).replace(".", ",")}`;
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

  if (leg.mode === "metro") {
    const linePart = leg.line?.trim() ? ` ${leg.line.trim()}` : "";
    const headsignPart = leg.headsign?.trim() ? ` (sentido ${leg.headsign.trim()})` : "";
    return `${num}. Metrô${linePart}${headsignPart}: ${fromName} → ${toName}${timeRange}`;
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

  const header =
    resolvedOrigin && resolvedDestination
      ? `Rota no Antiwalk: ${resolvedOrigin} → ${resolvedDestination}`
      : "Rota no Antiwalk";

  const summaryParts: string[] = [formatDuration(option.durationMinutes)];
  const arrivalClock = localTime(option.arrivalAt);
  if (arrivalClock !== "--:--") {
    summaryParts.push(`chegada prevista às ${arrivalClock}`);
  }
  summaryParts.push(formatTransfers(option.transfers));

  const fare = formatFare(option.baseFare);
  if (fare) {
    summaryParts.push(`tarifa ${fare}`);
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
  return shareJourneySummary(formatJourneyShareText(option, originName, destinationName));
}
