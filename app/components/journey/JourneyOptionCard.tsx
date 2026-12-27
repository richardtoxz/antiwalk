"use client";

import {
  Bus,
  Check,
  ChevronDown,
  ChevronRight,
  Footprints,
  MapPin,
  Share2,
  TrainFront,
} from "lucide-react";
import { shareJourneyOption } from "@/lib/navigation/journey-share";
import { localTime, type JourneyOption } from "@/lib/transport/journeys";
import { cn } from "@/lib/utils";
import { useTransientStatus } from "../sheet/useTransientStatus";
import {
  computeLegProportions,
  formatDurationMinutes,
  formatFareBRL,
  formatTransferCount,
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
  badges: JourneyBadge[];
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

function stopsLabel(count: number): string {
  return count === 1 ? "1 parada" : `${count} paradas`;
}

export default function JourneyOptionCard({
  option,
  badges,
  originName,
  destinationName,
  onSelect,
}: JourneyOptionCardProps) {
  const { message: shareFeedback, announce: announceShareFeedback } =
    useTransientStatus();
  const proportions = computeLegProportions(option);
  const firstDeparture = option.legs[0]?.departureAt;
  const departureClock = firstDeparture ? localTime(firstDeparture) : null;
  const arrivalClock = localTime(option.arrivalAt);
  const fare = formatFareBRL(option.baseFare);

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
    <li className={cn(CARD_SURFACE, "rounded-[1.25rem] p-4")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-2xl font-bold tracking-[-0.02em] tabular-nums">
              {formatDurationMinutes(option.durationMinutes)}
            </span>
            <span className="text-sm font-medium tabular-nums text-foreground/80">
              {departureClock && departureClock !== "--:--"
                ? `${departureClock} → ${arrivalClock}`
                : `Chega às ${arrivalClock}`}
            </span>
          </div>
        </div>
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
          className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-foreground/[0.07] p-0.5 dark:bg-white/[0.08]"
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
              ) : leg.mode === "metro" ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-white shadow-2xs"
                  style={{ backgroundColor: proportion?.color }}
                >
                  <TrainFront className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>Metrô</span>
                  {stopsCount !== null && (
                    <span className="opacity-90">
                      · {stopsLabel(stopsCount)}
                    </span>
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
                      · {stopsLabel(stopsCount)}
                    </span>
                  )}
                </span>
              )}
            </span>
          );
        })}
      </div>

      <p className="mt-2.5 text-xs font-medium leading-relaxed tabular-nums text-foreground/80">
        {formatTransferCount(option.transfers)} · {option.walkMeters} m a pé
        {fare ? ` · Tarifa estimada ${fare}` : ""}
      </p>

      {option.tightConnection && (
        <p className="mt-2 inline-flex rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200">
          Conexão apertada: um atraso pode comprometer a troca.
        </p>
      )}

      <details className="group mt-3">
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
                        : leg.mode === "metro"
                          ? "text-white"
                          : "border border-foreground/25 bg-background/75 text-foreground",
                    )}
                    style={
                      leg.mode === "metro"
                        ? { backgroundColor: proportion?.color }
                        : undefined
                    }
                  >
                    {leg.mode === "walk" ? (
                      <Footprints className="h-3.5 w-3.5" />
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
                  ) : (
                    <>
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
                        Desembarque: {leg.to.name} ({localTime(leg.arrivalAt)})
                      </p>
                      <p className="mt-0.5 text-xs text-foreground/80 tabular-nums">
                        {leg.source === "realtime"
                          ? "Previsão ao vivo"
                          : leg.source === "estimated"
                            ? "Horário estimado"
                            : "Horário programado"}
                        {stopsCount !== null ? ` · ${stopsLabel(stopsCount)}` : ""}
                        {proportion
                          ? ` · ${formatDurationMinutes(proportion.durationMinutes)}`
                          : ""}
                        {leg.headsign ? ` · sentido ${leg.headsign}` : ""}
                      </p>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </details>

      <div className="mt-3 flex flex-col gap-2 min-[340px]:flex-row">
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
