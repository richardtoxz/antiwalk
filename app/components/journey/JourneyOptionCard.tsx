"use client";

import { useState } from "react";
import {
  Bike,
  Bus,
  Check,
  ChevronDown,
  ChevronRight,
  Footprints,
  MapPin,
  Share2,
  Ticket,
  TrainFront,
} from "lucide-react";
import { minutesBetween } from "@/lib/navigation/journey-fare";
import { nextBusNote, otherLinesNote } from "@/lib/navigation/journey-guide";
import type { FirstBus } from "@/lib/navigation/next-bus";
import { shareJourneyOption } from "@/lib/navigation/journey-share";
import { clockWithDay, localTime, timeWithDay, type JourneyOption } from "@/lib/transport/journeys";
import { cn } from "@/lib/utils";
import WalkProgress from "../WalkProgress";
import LineChip, { contrastingTextColor } from "../LineChip";
import SourceBadge from "../sheet/SourceBadge";
import { useTransientStatus } from "../sheet/useTransientStatus";
import {
  computeLegProportions,
  formatDistanceMeters,
  formatDurationMinutes,
  formatTransferCount,
  getOptionBikeMeters,
  getOptionDepartureAt,
  getOptionTravelMinutes,
  getTransferForLegIndex,
  summarizeJourneyFare,
  type JourneyBadge,
} from "./journey-metrics";

const CARD_SURFACE =
  "glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card";

const WALK_STRIPE_STYLE = {
  backgroundImage:
    "repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 22%, transparent) 0 4px, transparent 4px 8px)",
};

export interface JourneyOptionCardProps {
  option: JourneyOption;
  now: number;
  badges: JourneyBadge[];
  /** The one drawn on the map. On phones the others show only what tells them apart. */
  selected: boolean;
  onPreview: () => void;
  /** It starts with the first bus to pass, not only with some bus. */
  first: boolean;
  /** The bus this journey starts with, when it is worth showing before the rest. */
  bus?: FirstBus;
  /** Another bus that passes later and arrives well before it. */
  quicker?: FirstBus | null;
  /** What stops this journey from working now, by the latest times of its first bus. */
  problem?: string;
  originName?: string;
  destinationName?: string;
  onSelect: (option: JourneyOption) => void;
}

function badgeClassName(kind: JourneyBadge["kind"]): string {
  if (kind === "fastest") {
    return "bg-cta text-cta-foreground font-bold";
  }
  if (kind === "direct") {
    return "border border-emerald-700/30 bg-emerald-500/15 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200 font-semibold";
  }
  return "border border-foreground/18 bg-foreground/[0.07] text-foreground dark:bg-white/[0.09] font-semibold";
}

function stopsLabel(count: number, mode: JourneyOption["legs"][number]["mode"]): string {
  if (mode === "metro") return count === 1 ? "1 estação" : `${count} estações`;
  return count === 1 ? "1 parada" : `${count} paradas`;
}

function metroSourceLabel(source: JourneyOption["legs"][number]["source"]): string {
  if (source === "realtime") return "Previsão ao vivo";
  if (source === "estimated") return "Grade estimada do Metrô-DF";
  return "Horário programado";
}

function busSourceLabel(source: JourneyOption["legs"][number]["source"]): string {
  if (source === "realtime") return "Previsão ao vivo";
  if (source === "estimated") return "Horário estimado";
  return "Horário programado";
}

/** Which bus to take, where and when: what matters before the rest of the journey. */
function NextBusHeadline({
  bus: { option, leg, at, source, walkMeters, leaveBy },
  quicker,
  now,
}: {
  bus: FirstBus;
  quicker?: FirstBus | null;
  now: number;
}) {
  const minutes = Math.ceil((at - now) / 60_000);
  const time = (ms: number) => clockWithDay(new Date(ms).toISOString(), now);
  return (
    <div className="mb-2.5 border-b border-foreground/12 pb-2.5 md:mb-3.5 md:pb-3.5">
      <div className="flex items-center justify-between gap-2 md:block">
        <div className="flex flex-wrap items-center gap-2">
          <LineChip line={leg.line ?? "Ônibus"} color={null} />
          <SourceBadge source={source} />
        </div>
        <p className="whitespace-nowrap text-right text-2xl font-bold leading-tight tracking-[-0.02em] tabular-nums md:mt-2 md:text-left">
          <span className="sr-only md:not-sr-only">{minutes <= 0 ? "Passa " : "Passa em "}</span>
          {minutes <= 0 ? "agora" : formatDurationMinutes(minutes)}{" "}
          <span className="text-sm font-medium tracking-normal text-foreground/80">
            {timeWithDay(new Date(at).toISOString(), now)}
          </span>
        </p>
      </div>
      <p className="mt-1.5 break-words text-sm font-medium max-md:line-clamp-2">
        Pegue em {leg.from.name}
      </p>
      {leg.headsign && <p className="text-xs text-foreground/80 max-md:truncate md:text-sm">Sentido {leg.headsign}</p>}
      <p className="mt-0.5 text-sm tabular-nums text-foreground/80">
        {walkMeters > 0 ? `${formatDistanceMeters(walkMeters)} a pé` : "Sem caminhada"} ·{" "}
        <span className="font-semibold text-foreground">
          {leaveBy - now < 60_000 ? "saia agora" : `saia até ${time(leaveBy)}`}
        </span>
      </p>
      {quicker && (
        <p className="mt-2 rounded-xl bg-foreground/[0.06] px-2.5 py-1.5 text-xs font-medium tabular-nums">
          Se puder esperar: a linha {quicker.leg.line} passa às {localTime(new Date(quicker.at).toISOString())} e chega{" "}
          {formatDurationMinutes(minutesBetween(Date.parse(quicker.option.arrivalAt), Date.parse(option.arrivalAt)))} antes.
        </p>
      )}
    </div>
  );
}

export default function JourneyOptionCard({
  option,
  now,
  badges,
  selected,
  onPreview,
  first,
  bus,
  quicker,
  problem,
  originName,
  destinationName,
  onSelect,
}: JourneyOptionCardProps) {
  const { message: shareFeedback, announce: announceShareFeedback } =
    useTransientStatus();
  const [expanded, setExpanded] = useState(false);
  const more = selected && expanded;
  const proportions = computeLegProportions(option);
  const firstDeparture = getOptionDepartureAt(option);
  const departureClock = firstDeparture ? clockWithDay(firstDeparture, now) : null;
  const arrivalClock = localTime(option.arrivalAt);
  const bikeMeters = getOptionBikeMeters(option);
  const onlyWalk = option.legs.length === 1 && option.legs[0].mode === "walk" ? option.legs[0] : null;
  const fareSummary = summarizeJourneyFare(option);
  const hasEstimatedMetro = option.legs.some(
    (leg) => leg.mode === "metro" && leg.source === "estimated",
  );
  const showDetailedFareBox = Boolean(
    fareSummary.vaiDeGraca ||
      fareSummary.integrated ||
      fareSummary.formattedSavings ||
      fareSummary.bikeRentalExcluded ||
      fareSummary.integrationAreas.length > 0 ||
      (option.fareDetails && fareSummary.formattedFare !== null),
  );

  const handleShare = async () => {
    const result = await shareJourneyOption(option, originName, destinationName);
    if (result === "copied") {
      announceShareFeedback("Resumo copiado!");
    } else if (result === "failed") {
      announceShareFeedback("Não foi possível compartilhar agora.");
    }
  };

  const barSummary = proportions
    .map((seg) => `${seg.label} (${seg.durationMinutes} min)`)
    .join(", ");

  return (
    <li
      className={cn(
        CARD_SURFACE,
        "relative rounded-[1.25rem] p-3 md:p-4",
        selected && "max-md:border-cta/70",
      )}
    >
      {bus && (
        <div className={cn(!first && "md:hidden")}>
          <NextBusHeadline bus={bus} quicker={quicker} now={now} />
        </div>
      )}
      {problem && (
        <p className="mb-3 rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button
          type="button"
          aria-pressed={selected}
          onClick={onPreview}
          // On phones the whole card of another route is its target.
          className={cn(
            "min-w-0 rounded-lg text-left max-md:-my-1.5 max-md:py-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            !selected && "max-md:after:absolute max-md:after:inset-0 max-md:after:rounded-[1.25rem]",
          )}
        >
          <span className="sr-only">Mostrar no mapa a rota de </span>
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-2xl font-bold tracking-[-0.02em] tabular-nums">
              {formatDurationMinutes(getOptionTravelMinutes(option))}
            </span>
            <span className="text-sm font-medium tabular-nums text-foreground/80">
              {departureClock
                ? `${departureClock} → ${arrivalClock}`
                : `Chega às ${arrivalClock}`}
            </span>
          </span>
        </button>
        {badges.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {badges.map((badge) => (
              <span
                key={badge.kind}
                className={cn(
                  "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] leading-tight",
                  badgeClassName(badge.kind),
                )}
              >
                {badge.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {proportions.length > 0 && (
        <div
          role="img"
          aria-label={`Proporção dos trechos: ${barSummary}`}
          className="mt-3 hidden h-2.5 w-full gap-0.5 md:flex overflow-hidden rounded-full bg-foreground/[0.07] p-0.5 dark:bg-white/[0.08]"
        >
          {proportions.map((seg) => (
            <span
              key={`bar-${seg.legIndex}-${seg.mode}`}
              title={`${seg.label} · ${seg.durationMinutes} min`}
              style={
                seg.mode === "walk"
                  ? { width: `${seg.percent}%`, ...WALK_STRIPE_STYLE }
                  : { width: `${seg.percent}%`, backgroundColor: seg.color }
              }
              className={cn(
                "h-full rounded-full transition-all",
                seg.mode === "walk" &&
                  "bg-foreground/15 text-foreground/60 dark:bg-white/15",
              )}
            />
          ))}
        </div>
      )}

      <div
        className="mt-3 flex flex-wrap items-center gap-1.5"
        aria-label="Trechos da rota"
      >
        {option.legs.map((leg, index) => {
          const proportion = proportions[index];
          const stopsCount = proportion?.stopsCount ?? null;
          const legKey = `${leg.mode}:${leg.line ?? ""}:${leg.departureAt}:${index}`;
          return (
            <span key={legKey} className="inline-flex items-center gap-1.5">
              {index > 0 && (
                <ChevronRight
                  className="h-3.5 w-3.5 shrink-0 text-foreground/60"
                  aria-hidden
                />
              )}
              {leg.mode === "walk" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-foreground/15 bg-background/70 px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
                  <Footprints className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {leg.distanceMeters != null
                    ? `${leg.distanceMeters} m`
                    : "A pé"}
                </span>
              ) : leg.mode === "bike" ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums text-white shadow-2xs"
                  style={{ backgroundColor: proportion?.color }}
                >
                  <Bike className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>Bike</span>
                  {leg.distanceMeters != null && (
                    <span className="opacity-95">
                      · {formatDistanceMeters(leg.distanceMeters)}
                    </span>
                  )}
                </span>
              ) : leg.mode === "metro" ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold shadow-2xs"
                  style={{ backgroundColor: proportion?.color, color: contrastingTextColor(proportion?.color ?? "") }}
                  title={
                    leg.source === "estimated"
                      ? "Grade estimada do Metrô-DF"
                      : undefined
                  }
                >
                  <TrainFront className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>Metrô</span>
                  {stopsCount !== null && (
                    <span>· {stopsLabel(stopsCount, leg.mode)}</span>
                  )}
                  {leg.source === "estimated" && (
                    <span>· est.</span>
                  )}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-foreground/25 bg-background/80 px-2.5 py-1 text-xs font-bold tabular-nums text-foreground">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/15"
                    style={{ backgroundColor: proportion?.color }}
                    aria-hidden
                  />
                  <Bus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>{leg.line}</span>
                  {stopsCount !== null && (
                    <span className="font-medium text-foreground/75">
                      · {stopsLabel(stopsCount, leg.mode)}
                    </span>
                  )}
                  {leg.source === "realtime" && (
                    <span className="font-medium text-foreground/75">· ao vivo</span>
                  )}
                </span>
              )}
            </span>
          );
        })}
      </div>

      {onlyWalk?.distanceMeters != null && (
        <WalkProgress meters={onlyWalk.distanceMeters} total={onlyWalk.distanceMeters} remaining className="mt-3" />
      )}

      <div className={cn(!more && "max-md:hidden")}>
      <p className="mt-2.5 text-xs font-medium leading-relaxed tabular-nums text-foreground/80">
        {formatTransferCount(option.transfers)} · {option.walkMeters} m a pé
        {bikeMeters > 0 ? ` · ${formatDistanceMeters(bikeMeters)} de bike` : ""}
        {!showDetailedFareBox && fareSummary.formattedFare
          ? ` · Tarifa estimada ${fareSummary.formattedFare}`
          : ""}
      </p>

      {showDetailedFareBox && (
        <div className="mt-2 rounded-xl border border-foreground/12 bg-background/45 px-2.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <Ticket
              className="h-3.5 w-3.5 shrink-0 text-foreground/75"
              aria-hidden
            />
            {fareSummary.formattedFare && (
              <span className="font-semibold tabular-nums text-foreground">
                {fareSummary.formattedFare}
              </span>
            )}
            {fareSummary.formattedFullFare && fareSummary.formattedSavings && (
              <span className="tabular-nums text-foreground/60 line-through">
                {fareSummary.formattedFullFare}
              </span>
            )}
            {fareSummary.usesMobilidadeCard &&
              (fareSummary.formattedFare ||
                fareSummary.integrated ||
                fareSummary.vaiDeGraca) && (
                <span className="text-foreground/75">
                  {fareSummary.formattedFare ? "· Cartão Mobilidade" : "Cartão Mobilidade"}
                </span>
              )}
            {fareSummary.vaiDeGraca && (
              <span className="inline-flex items-center rounded-full border border-emerald-700/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold leading-tight text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200">
                Vai de Graça
              </span>
            )}
            {fareSummary.integrated && (
              <span className="inline-flex items-center rounded-full border border-sky-700/30 bg-sky-500/12 px-2 py-0.5 text-[11px] font-semibold leading-tight text-sky-950 dark:border-sky-300/30 dark:bg-sky-400/15 dark:text-sky-200">
                Integrada
              </span>
            )}
            {fareSummary.formattedSavings && (
              <span className="inline-flex items-center rounded-full border border-emerald-700/25 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold leading-tight tabular-nums text-emerald-950 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-200">
                Economia de {fareSummary.formattedSavings}
              </span>
            )}
          </div>
          {fareSummary.integrationAreas.length > 0 && (
            <p className="mt-1 text-[11px] leading-snug text-foreground/75">
              Integração: {fareSummary.integrationAreas.join(" · ")}
            </p>
          )}
          {fareSummary.bikeRentalExcluded && (
            <p className="mt-1 text-[11px] leading-snug text-teal-900 dark:text-teal-300">
              Aluguel do Bike Brasília cobrado à parte.
            </p>
          )}
        </div>
      )}

      </div>

      {hasEstimatedMetro && (
        <p className="mt-2 inline-flex rounded-xl border border-sky-700/25 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-950 dark:border-sky-300/25 dark:bg-sky-400/12 dark:text-sky-200">
          Grade estimada do Metrô-DF (não ao vivo).
        </p>
      )}

      {option.tightConnection && (
        <p className="mt-2 inline-flex rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200">
          Conexão apertada: um atraso pode comprometer a troca.
        </p>
      )}

      {option.legs.map((leg, index) => {
        const nextBus = nextBusNote(leg);
        return nextBus?.last ? (
          <p
            key={index}
            className="mt-2 inline-flex rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200"
          >
            {nextBus.text}
          </p>
        ) : null;
      })}

      {selected && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="glass-interactive mt-3 flex min-h-11 w-full items-center justify-between rounded-xl border border-foreground/12 bg-background/45 px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
        >
          {expanded ? "Fechar detalhes" : "Tarifa, passos e compartilhar"}
          <ChevronDown className={cn("h-4 w-4 shrink-0", expanded && "rotate-180")} aria-hidden />
        </button>
      )}

      <details className={cn("group mt-3", !more && "max-md:hidden")}>
        <summary className="glass-interactive flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-foreground/12 bg-background/45 px-3 py-2 text-sm font-semibold text-foreground hover:bg-background/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <span>Ver passo a passo</span>
          <ChevronDown
            className="h-4 w-4 shrink-0 text-foreground/75 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </summary>

        <ol className="mt-2.5 space-y-3 pb-1">
          {option.legs.map((leg, index) => {
            const hasNext = index < option.legs.length - 1;
            const proportion = proportions[index];
            const stopsCount = proportion?.stopsCount ?? null;
            const transfer = getTransferForLegIndex(option, index);
            const nextBus = nextBusNote(leg);
            const otherLines = otherLinesNote(leg, 0);
            const stepKey = `${leg.mode}:${leg.line ?? ""}:${leg.departureAt}:${index}`;
            return (
              <li key={stepKey} className="flex gap-2.5 text-sm">
                <div
                  className="flex flex-col items-center"
                  aria-hidden="true"
                >
                  <span
                    className={cn(
                      "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                      leg.mode === "walk"
                        ? "border border-foreground/15 bg-background/75 text-foreground/85"
                        : leg.mode === "metro" || leg.mode === "bike"
                          ? "text-white"
                          : "border border-foreground/25 bg-background/75 text-foreground",
                    )}
                    style={
                      leg.mode === "metro" || leg.mode === "bike"
                        ? { backgroundColor: proportion?.color }
                        : undefined
                    }
                  >
                    {leg.mode === "walk" ? (
                      <Footprints className="h-3.5 w-3.5" />
                    ) : leg.mode === "bike" ? (
                      <Bike className="h-3.5 w-3.5" />
                    ) : leg.mode === "metro" ? (
                      <TrainFront className="h-3.5 w-3.5" />
                    ) : (
                      <Bus className="h-3.5 w-3.5" />
                    )}
                  </span>
                  {hasNext && (
                    <span className="mt-1 w-px flex-1 bg-foreground/20" />
                  )}
                </div>

                <div className="min-w-0 flex-1 pb-1">
                  {leg.mode === "walk" ? (
                    <>
                      <p className="break-words font-medium">
                        {leg.distanceMeters != null
                          ? `Caminhar cerca de ${leg.distanceMeters} m`
                          : "Caminhar até o próximo ponto"}
                        {proportion
                          ? ` · ${formatDurationMinutes(proportion.durationMinutes)}`
                          : ""}
                      </p>
                      <p className="mt-0.5 break-words text-xs text-foreground/80">
                        De {leg.from.name} até {leg.to.name}
                      </p>
                      <p className="mt-0.5 text-xs text-foreground/80">
                        {leg.walkingRoute === "geoapify"
                          ? "Caminho pelas ruas, tempo estimado"
                          : "Caminhada aproximada, confira os acessos"}
                      </p>
                      {Boolean(leg.steps?.length) && (
                        <details className="group/walk mt-1.5">
                          <summary className="glass-interactive flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-foreground/12 bg-background/45 px-2.5 text-xs font-semibold text-foreground hover:bg-background/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                            <span>Orientações a pé</span>
                            <ChevronDown
                              className="h-3.5 w-3.5 shrink-0 text-foreground/75 transition-transform duration-150 group-open/walk:rotate-180 motion-reduce:transition-none"
                              aria-hidden
                            />
                          </summary>
                          <ol className="mt-1.5 space-y-1.5 pl-2.5 text-xs leading-relaxed text-foreground/80">
                            {leg.steps?.map((step, stepIndex) => (
                              <li
                                key={`${stepIndex}:${step.instruction}`}
                                className="break-words"
                              >
                                {step.instruction}
                                {step.distanceMeters > 0
                                  ? ` (${step.distanceMeters} m)`
                                  : ""}
                              </li>
                            ))}
                          </ol>
                        </details>
                      )}
                    </>
                  ) : leg.mode === "bike" ? (
                    <>
                      <p className="break-words font-medium">
                        {leg.provider || "Bike Brasília"}
                        {leg.distanceMeters != null
                          ? ` · ${formatDistanceMeters(leg.distanceMeters)}`
                          : ""}
                        {proportion
                          ? ` · ${formatDurationMinutes(proportion.durationMinutes)}`
                          : ""}
                      </p>
                      <p className="mt-0.5 break-words text-xs text-foreground/80">
                        Retirar em: {leg.from.name}
                        {typeof leg.from.bikesAvailable === "number"
                          ? ` (${leg.from.bikesAvailable} ${leg.from.bikesAvailable === 1 ? "bike" : "bikes"} agora)`
                          : ""}
                      </p>
                      <p className="mt-0.5 break-words text-xs text-foreground/80">
                        Devolver em: {leg.to.name}
                        {typeof leg.to.docksAvailable === "number"
                          ? ` (${leg.to.docksAvailable} ${leg.to.docksAvailable === 1 ? "vaga" : "vagas"} agora)`
                          : ""}
                      </p>
                      <p className="mt-0.5 text-xs text-foreground/80 tabular-nums">
                        {localTime(leg.departureAt)}–{localTime(leg.arrivalAt)}{" "}
                        · Trajeto estimado · aluguel à parte
                      </p>
                    </>
                  ) : (
                    <>
                      {transfer && (transfer.integrated || transfer.area?.name) && (
                        <p className="mb-1 inline-flex flex-wrap items-center gap-1 rounded-full border border-sky-700/25 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-950 dark:border-sky-300/25 dark:bg-sky-400/12 dark:text-sky-200">
                          {transfer.integrated
                            ? "Integração tarifária"
                            : "Área de integração"}
                          {transfer.area?.name ? ` · ${transfer.area.name}` : ""}
                        </p>
                      )}
                      <p className="break-words font-medium">
                        {leg.mode === "metro"
                          ? "Metrô"
                          : `Ônibus · Linha ${leg.line}`}{" "}
                        às {localTime(leg.departureAt)}
                      </p>
                      <p className="mt-0.5 break-words text-xs text-foreground/80">
                        Embarque: {leg.from.name}
                      </p>
                      <p className="mt-0.5 break-words text-xs text-foreground/80">
                        Desembarque: {leg.to.name} ({leg.to.estimated && "cerca de "}{localTime(leg.arrivalAt)})
                      </p>
                      <p className="mt-0.5 text-xs text-foreground/80 tabular-nums">
                        {leg.mode === "metro"
                          ? metroSourceLabel(leg.source)
                          : busSourceLabel(leg.source)}
                        {stopsCount !== null ? ` · ${stopsLabel(stopsCount, leg.mode)}` : ""}
                        {proportion
                          ? ` · ${formatDurationMinutes(proportion.durationMinutes)}`
                          : ""}
                        {leg.headsign ? ` · sentido ${leg.headsign}` : ""}
                      </p>
                      {otherLines && (
                        <p className="mt-0.5 break-words text-xs text-foreground/80 tabular-nums">{otherLines}</p>
                      )}
                      {nextBus && !nextBus.last && (
                        <p className="mt-0.5 text-xs text-foreground/80 tabular-nums">{nextBus.text}</p>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </details>

      <div className={cn("mt-3 flex flex-col gap-2 min-[340px]:flex-row", !more && "max-md:hidden")}>
        <button
          type="button"
          onClick={() => onSelect(option)}
          className="glass-interactive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-foreground/20 bg-background/75 px-4 text-sm font-semibold text-foreground hover:bg-background/95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <MapPin className="h-4 w-4 shrink-0" aria-hidden />
          <span>Ver rota no mapa</span>
        </button>
        <button
          type="button"
          onClick={handleShare}
          className="glass-pill glass-interactive flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Share2 className="h-4 w-4 shrink-0" aria-hidden />
          <span>Compartilhar</span>
        </button>
      </div>

      {shareFeedback && (
        <p
          role="status"
          aria-live="polite"
          className="glass-pill mt-2 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
        >
          <Check
            className="h-3.5 w-3.5 shrink-0 text-amber-900 dark:text-cta"
            aria-hidden
          />
          <span>{shareFeedback}</span>
        </p>
      )}
    </li>
  );
}
