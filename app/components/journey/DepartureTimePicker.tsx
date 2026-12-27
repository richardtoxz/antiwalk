"use client";

import { useId } from "react";
import { CalendarClock, Clock } from "lucide-react";
import { useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";

export const MAX_DEPARTURE_FUTURE_MS = 7 * 24 * 60 * 60 * 1000;
export const MIN_DEPARTURE_PAST_GRACE_MS = 60 * 1000;
export const METRO_REALTIME_HORIZON_MS = 180_000;

const CARD_SURFACE =
  "glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card";

const PRESETS = [
  { id: "15m", label: "+15 min" },
  { id: "30m", label: "+30 min" },
  { id: "1h", label: "+1 h" },
  { id: "tomorrow-8", label: "Amanhã 08:00" },
] as const;

type PresetId = (typeof PRESETS)[number]["id"];

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function toLocalDateTimeValue(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function parseLocalDateTimeValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}

function computePresetMs(preset: PresetId, nowMs: number): number {
  const effectiveNow = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  const roundedBase = Math.ceil(effectiveNow / 60_000) * 60_000;
  switch (preset) {
    case "15m":
      return roundedBase + 15 * 60_000;
    case "30m":
      return roundedBase + 30 * 60_000;
    case "1h":
      return roundedBase + 60 * 60_000;
    case "tomorrow-8": {
      const tomorrow = new Date(effectiveNow);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(8, 0, 0, 0);
      return tomorrow.getTime();
    }
  }
}

export function isDepartureWithinBackendWindow(
  departureAt: string | null,
  nowMs: number,
): boolean {
  if (departureAt === null) return true;
  const parsed = Date.parse(departureAt);
  if (!Number.isFinite(parsed)) return false;
  if (!Number.isFinite(nowMs) || nowMs <= 0) return true;
  return (
    parsed >= nowMs - MIN_DEPARTURE_PAST_GRACE_MS &&
    parsed <= nowMs + MAX_DEPARTURE_FUTURE_MS
  );
}

export interface DepartureTimePickerProps {
  departureAt: string | null;
  onChange: (nextIso: string | null) => void;
  now?: number;
}

export default function DepartureTimePicker({
  departureAt,
  onChange,
  now: nowProp,
}: DepartureTimePickerProps) {
  const inputId = useId();
  const clockNow = useVisibleClock(30_000);
  const now = nowProp ?? clockNow;
  const isScheduled = departureAt !== null;
  const scheduledMs = departureAt ? Date.parse(departureAt) : NaN;
  const hasValidScheduled = isScheduled && Number.isFinite(scheduledMs);

  const hasClock = Number.isFinite(now) && now > 0;
  const minValue = hasClock ? toLocalDateTimeValue(now) : undefined;
  const maxValue = hasClock
    ? toLocalDateTimeValue(now + MAX_DEPARTURE_FUTURE_MS)
    : undefined;
  const inputValue = hasValidScheduled ? toLocalDateTimeValue(scheduledMs) : "";

  const withinWindow = isDepartureWithinBackendWindow(departureAt, now);
  const isFutureBeyond3Min =
    hasValidScheduled &&
    hasClock &&
    scheduledMs - now > METRO_REALTIME_HORIZON_MS;

  const handleSelectScheduled = () => {
    if (isScheduled) return;
    const initialMs = computePresetMs("15m", now);
    onChange(new Date(initialMs).toISOString());
  };

  const handlePreset = (preset: PresetId) => {
    const targetMs = computePresetMs(preset, now);
    onChange(new Date(targetMs).toISOString());
  };

  const handleInputChange = (rawValue: string) => {
    if (!rawValue) return;
    const parsed = parseLocalDateTimeValue(rawValue);
    if (!parsed) return;
    onChange(parsed.toISOString());
  };

  return (
    <fieldset className="mt-4">
      <legend className="text-xs font-semibold text-foreground/85">
        Horário de saída
      </legend>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={!isScheduled}
          onClick={() => onChange(null)}
          className={cn(
            "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            !isScheduled
              ? "border-primary bg-primary text-primary-foreground shadow-sm"
              : cn(CARD_SURFACE, "rounded-xl text-foreground hover:bg-card/85"),
          )}
        >
          <Clock className="h-4 w-4 shrink-0" aria-hidden />
          <span>Sair agora</span>
        </button>

        <button
          type="button"
          aria-pressed={isScheduled}
          onClick={handleSelectScheduled}
          className={cn(
            "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            isScheduled
              ? "border-primary bg-primary text-primary-foreground shadow-sm"
              : cn(CARD_SURFACE, "rounded-xl text-foreground hover:bg-card/85"),
          )}
        >
          <CalendarClock className="h-4 w-4 shrink-0" aria-hidden />
          <span>Agendar saída</span>
        </button>
      </div>

      {isScheduled && (
        <div className={cn(CARD_SURFACE, "mt-2.5 rounded-[1.25rem] p-3")}>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Atalhos de horário"
          >
            {PRESETS.map((preset) => (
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
            Data e hora da saída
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

          {withinWindow && isFutureBeyond3Min && (
            <p className="mt-2 rounded-xl border border-amber-700/25 bg-amber-500/12 px-2.5 py-1.5 text-xs leading-relaxed text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/12 dark:text-amber-200">
              Para horários futuros, o cálculo usa a programação dos ônibus
              (previsões do metrô valem apenas para saída agora).
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
