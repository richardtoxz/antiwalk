"use client";

import { useId, useState } from "react";
import { CalendarClock, Clock, Flag, Info } from "lucide-react";
import { useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import {
  ARRIVE_TIME_PRESETS,
  DEPART_TIME_PRESETS,
  MAX_DEPARTURE_FUTURE_MS,
  METRO_REALTIME_HORIZON_MS,
  MIN_DEPARTURE_PAST_GRACE_MS,
  computeJourneyTimePresetMs,
  getMetroScheduleNoticeKind,
  isDepartureWithinBackendWindow,
  isJourneyTimeWithinBackendWindow,
  parseLocalDateTimeValue,
  toLocalDateTimeValue,
  type JourneyTimeMode,
  type JourneyTimePresetId,
} from "./journey-time-helpers";

export {
  MAX_DEPARTURE_FUTURE_MS,
  METRO_REALTIME_HORIZON_MS,
  MIN_DEPARTURE_PAST_GRACE_MS,
  isDepartureWithinBackendWindow,
  isJourneyTimeWithinBackendWindow,
  type JourneyTimeMode,
};

const CARD_SURFACE =
  "glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card";

export interface DepartureTimePickerProps {
  temporalPlanning?: boolean;
  timeMode: JourneyTimeMode;
  targetTime: string | null;
  onChange: (nextMode: JourneyTimeMode, nextIso: string | null) => void;
  now?: number;
}

export default function DepartureTimePicker({
  temporalPlanning = false,
  timeMode,
  targetTime,
  onChange,
  now: nowProp,
}: DepartureTimePickerProps) {
  const inputId = useId();
  const clockNow = useVisibleClock(30_000);
  const now = nowProp ?? clockNow;

  // The time put there by switching modes, until the passenger chooses one.
  const [suggestedTime, setSuggestedTime] = useState<string | null>(null);

  const effectiveMode: JourneyTimeMode =
    !temporalPlanning && timeMode === "arrive" ? "depart" : timeMode;
  const isScheduled = effectiveMode !== "now";
  const scheduledMs = targetTime ? Date.parse(targetTime) : NaN;
  const hasValidScheduled = isScheduled && Number.isFinite(scheduledMs);

  const hasClock = Number.isFinite(now) && now > 0;
  const minValue = hasClock ? toLocalDateTimeValue(now) : undefined;
  const maxValue = hasClock
    ? toLocalDateTimeValue(now + MAX_DEPARTURE_FUTURE_MS)
    : undefined;
  const inputValue = hasValidScheduled ? toLocalDateTimeValue(scheduledMs) : "";

  const withinWindow = isJourneyTimeWithinBackendWindow(
    effectiveMode,
    targetTime,
    now,
  );
  const metroNotice = getMetroScheduleNoticeKind(
    effectiveMode,
    targetTime,
    now,
    temporalPlanning,
  );

  const presets =
    effectiveMode === "arrive" ? ARRIVE_TIME_PRESETS : DEPART_TIME_PRESETS;

  const handleSelectMode = (nextMode: JourneyTimeMode) => {
    if (nextMode === "now") {
      onChange("now", null);
      return;
    }
    if (effectiveMode === nextMode && hasValidScheduled) return;
    if (hasValidScheduled && targetTime && targetTime !== suggestedTime) {
      onChange(nextMode, targetTime);
      return;
    }
    const defaultPreset: JourneyTimePresetId =
      nextMode === "arrive" ? "1h" : "15m";
    const initial = new Date(computeJourneyTimePresetMs(defaultPreset, now)).toISOString();
    setSuggestedTime(initial);
    onChange(nextMode, initial);
  };

  const handlePreset = (preset: JourneyTimePresetId) => {
    const targetMs = computeJourneyTimePresetMs(preset, now);
    onChange(effectiveMode === "now" ? "depart" : effectiveMode, new Date(targetMs).toISOString());
  };

  const handleInputChange = (rawValue: string) => {
    if (!rawValue) return;
    const parsed = parseLocalDateTimeValue(rawValue);
    if (!parsed) return;
    onChange(effectiveMode === "now" ? "depart" : effectiveMode, parsed.toISOString());
  };

  return (
    <fieldset className="mt-4">
      <legend className="text-xs font-semibold text-foreground/85">
        {temporalPlanning ? "Horário da viagem" : "Horário de saída"}
      </legend>
      <div
        className={cn(
          "mt-2 grid grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] gap-2",
          temporalPlanning && "gap-1.5",
        )}
      >
        <button
          type="button"
          aria-pressed={effectiveMode === "now"}
          onClick={() => handleSelectMode("now")}
          className={cn(
            "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            !temporalPlanning && "px-3 sm:text-sm",
            effectiveMode === "now"
              ? "border-primary bg-primary text-primary-foreground shadow-sm"
              : cn(CARD_SURFACE, "rounded-xl text-foreground hover:bg-card/85"),
          )}
        >
          <Clock className="h-4 w-4 shrink-0" aria-hidden />
          <span className="leading-tight">Sair agora</span>
        </button>

        <button
          type="button"
          aria-pressed={effectiveMode === "depart"}
          onClick={() => handleSelectMode("depart")}
          className={cn(
            "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            !temporalPlanning && "px-3 sm:text-sm",
            effectiveMode === "depart"
              ? "border-primary bg-primary text-primary-foreground shadow-sm"
              : cn(CARD_SURFACE, "rounded-xl text-foreground hover:bg-card/85"),
          )}
        >
          <CalendarClock className="h-4 w-4 shrink-0" aria-hidden />
          <span className="leading-tight">
            {temporalPlanning ? "Sair às" : "Agendar saída"}
          </span>
        </button>

        {temporalPlanning && (
          <button
            type="button"
            aria-pressed={effectiveMode === "arrive"}
            onClick={() => handleSelectMode("arrive")}
            className={cn(
              "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              effectiveMode === "arrive"
                ? "border-primary bg-primary text-primary-foreground shadow-sm"
                : cn(
                    CARD_SURFACE,
                    "rounded-xl text-foreground hover:bg-card/85",
                  ),
            )}
          >
            <Flag className="h-4 w-4 shrink-0" aria-hidden />
            <span className="leading-tight">Chegar até</span>
          </button>
        )}
      </div>

      {isScheduled && (
        <div className={cn(CARD_SURFACE, "mt-2.5 rounded-[1.25rem] p-3")}>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Atalhos de horário"
          >
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handlePreset(preset.id)}
                className="glass-pill glass-interactive inline-flex min-h-11 items-center rounded-full px-3 text-xs font-semibold tabular-nums text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <label
            htmlFor={inputId}
            className="mt-3 block text-xs font-semibold text-foreground/80"
          >
            {effectiveMode === "arrive"
              ? "Data e hora limite de chegada"
              : "Data e hora da saída"}
          </label>
          <input
            id={inputId}
            type="datetime-local"
            min={minValue}
            max={maxValue}
            value={inputValue}
            onChange={(event) => handleInputChange(event.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-foreground/20 bg-background/60 px-3 text-base font-medium tabular-nums text-foreground focus:border-foreground/65 focus:bg-background/85 focus:ring-2 focus:ring-foreground/15 focus:outline-none"
          />

          {!withinWindow && (
            <p
              role="alert"
              className="mt-2 rounded-xl border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium leading-relaxed text-destructive"
            >
              Escolha um horário entre agora e os próximos 7 dias.
            </p>
          )}

          {metroNotice === "legacy-bus-only" && (
            <p className="mt-2 rounded-xl border border-amber-700/25 bg-amber-500/12 px-2.5 py-1.5 text-xs leading-relaxed text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/12 dark:text-amber-200">
              Para horários futuros, o cálculo usa a programação dos ônibus
              (previsões do metrô valem apenas para saída agora).
            </p>
          )}

          {metroNotice === "estimated-metro" && (
            <p className="mt-2 flex items-start gap-2 rounded-xl border border-sky-700/25 bg-sky-500/10 px-2.5 py-2 text-xs leading-relaxed text-sky-950 dark:border-sky-300/25 dark:bg-sky-400/12 dark:text-sky-200">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                Para horários futuros ou chegada programada, o Metrô-DF usa
                grade estimada por faixa de operação e intervalo entre trens.
              </span>
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
