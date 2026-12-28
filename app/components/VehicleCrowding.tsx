"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Users } from "lucide-react";
import {
  CROWDING_LEVELS,
  crowdingAgeLabel,
  crowdingAriaLabel,
  crowdingErrorMessage,
  crowdingLabel,
  crowdingReportsLabel,
  crowdingSummaryLabel,
  getActiveCrowding,
  isValidCrowdingVehicleId,
  pickFresherCrowding,
  reportVehicleCrowding,
  type CrowdingLevel,
  type VehicleCrowding as VehicleCrowdingData,
} from "@/lib/transport/crowding";
import { useVehicleCrowdingQuery } from "@/lib/transport/hooks";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import { cn } from "@/lib/utils";
import TurnstileWidget, { TURNSTILE_ENABLED } from "./TurnstileWidget";
import { useTransientStatus } from "./sheet/useTransientStatus";

const LEVEL_BADGE_CLASSES: Record<CrowdingLevel, string> = {
  empty:
    "border-emerald-700/30 bg-emerald-500/15 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200",
  moderate:
    "border-amber-700/35 bg-amber-500/18 text-amber-950 dark:border-amber-300/35 dark:bg-amber-400/18 dark:text-amber-200",
  crowded:
    "border-destructive/35 bg-destructive/14 text-destructive dark:border-destructive/40 dark:bg-destructive/20",
};

const LEVEL_BUTTON_CLASSES: Record<CrowdingLevel, string> = {
  empty:
    "border-emerald-700/30 bg-emerald-500/12 text-emerald-950 hover:bg-emerald-500/20 dark:border-emerald-400/30 dark:bg-emerald-400/12 dark:text-emerald-200 dark:hover:bg-emerald-400/20",
  moderate:
    "border-amber-700/35 bg-amber-500/14 text-amber-950 hover:bg-amber-500/22 dark:border-amber-300/35 dark:bg-amber-400/14 dark:text-amber-200 dark:hover:bg-amber-400/22",
  crowded:
    "border-destructive/35 bg-destructive/12 text-destructive hover:bg-destructive/20 dark:border-destructive/40 dark:bg-destructive/16 dark:hover:bg-destructive/24",
};

const LEVEL_FILLED_BARS: Record<CrowdingLevel, number> = {
  empty: 1,
  moderate: 2,
  crowded: 3,
};

function CrowdingBars({
  level,
  className,
}: {
  level: CrowdingLevel;
  className?: string;
}) {
  const filled = LEVEL_FILLED_BARS[level];
  return (
    <span
      className={cn("inline-flex items-end gap-0.5", className)}
      aria-hidden
    >
      <span
        className={cn(
          "h-1.5 w-[3px] rounded-full bg-current",
          filled < 1 && "opacity-25",
        )}
      />
      <span
        className={cn(
          "h-2 w-[3px] rounded-full bg-current",
          filled < 2 && "opacity-25",
        )}
      />
      <span
        className={cn(
          "h-2.5 w-[3px] rounded-full bg-current",
          filled < 3 && "opacity-25",
        )}
      />
    </span>
  );
}

export function CrowdingBadge({
  crowding,
  now,
  showReports = false,
  className,
}: {
  crowding: VehicleCrowdingData | null | undefined;
  now: number;
  showReports?: boolean;
  className?: string;
}) {
  const active = now > 0 ? getActiveCrowding(crowding, now) : null;
  if (!active) return null;

  const summary = crowdingSummaryLabel(active, now);
  const aria = crowdingAriaLabel(active, now);

  return (
    <span
      aria-label={aria}
      title={aria}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
        LEVEL_BADGE_CLASSES[active.level],
        className,
      )}
    >
      <CrowdingBars level={active.level} />
      <span>{summary}</span>
      {showReports && active.reports > 1 && (
        <span className="opacity-80">
          · {crowdingReportsLabel(active.reports)}
        </span>
      )}
    </span>
  );
}

export interface VehicleCrowdingProps {
  vehicleId: string;
  /** Live crowding received from SSE, /routes/:id/vehicles, or Ride payload. */
  streamCrowding?: VehicleCrowdingData | null;
  now: number;
  /** Only enable GET /vehicles/:id/crowding for a single focused vehicle (never in lists). */
  fetchFromApi?: boolean;
  /** Whether the passenger can submit a one-tap crowding vote here. */
  allowReport?: boolean;
  /** "inline" fits inside a bus timeline row; "card" fits inside RidePanel. */
  variant?: "inline" | "card";
  className?: string;
}

export default function VehicleCrowding({
  vehicleId,
  streamCrowding,
  now,
  fetchFromApi = false,
  allowReport = true,
  variant = "inline",
  className,
}: VehicleCrowdingProps) {
  const queryClient = useQueryClient();
  const validVehicleId = isValidCrowdingVehicleId(vehicleId);
  const cachedCrowding = useVehicleCrowdingQuery(
    validVehicleId ? vehicleId : null,
    fetchFromApi && validVehicleId,
  );
  const [open, setOpen] = useState(false);
  const [busyLevel, setBusyLevel] = useState<CrowdingLevel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const { message: confirmation, announce } = useTransientStatus();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeCrowding =
    now > 0 ? pickFresherCrowding(streamCrowding, cachedCrowding, now) : null;

  const handleTurnstileToken = useCallback((nextToken: string) => {
    setToken(nextToken);
    if (nextToken) setTurnstileError(null);
  }, []);

  const toggleOpen = () => {
    const next = !open;
    setOpen(next);
    setError(null);
    setToken("");
    setTurnstileError(null);
  };

  const submit = async (level: CrowdingLevel) => {
    if (
      !validVehicleId ||
      busyLevel !== null ||
      (TURNSTILE_ENABLED && !token)
    ) {
      return;
    }
    setBusyLevel(level);
    setError(null);
    try {
      const updated = await reportVehicleCrowding(
        vehicleId,
        level,
        token || undefined,
      );
      if (!mountedRef.current) return;
      if (updated) {
        queryClient.setQueryData(
          transportQueryKeys.bus.crowding(vehicleId),
          updated,
        );
      }
      setOpen(false);
      setToken("");
      setTurnstileError(null);
      announce(`Lotação informada: ${crowdingLabel(level)}`);
    } catch (failure) {
      if (!mountedRef.current) return;
      setError(crowdingErrorMessage(failure));
      if (TURNSTILE_ENABLED) {
        setToken("");
        setResetKey((k) => k + 1);
      }
    } finally {
      if (mountedRef.current) {
        setBusyLevel(null);
      }
    }
  };

  if (!validVehicleId) return null;
  if (!allowReport) {
    if (!activeCrowding) return null;
    return (
      <div className={cn("mt-2 flex flex-wrap items-center gap-1.5", className)}>
        <CrowdingBadge
          crowding={activeCrowding}
          now={now}
          showReports={variant === "card"}
        />
      </div>
    );
  }

  const voteDisabled = busyLevel !== null || (TURNSTILE_ENABLED && !token);

  const reportPicker = open && (
    <div
      className={cn(
        variant === "card"
          ? "pb-3"
          : "mt-1.5 rounded-xl border border-foreground/15 bg-background/60 p-2.5",
      )}
    >
      <p className="text-[11px] font-medium text-foreground/75">
        Como está a lotação agora?
      </p>
      <div
        role="group"
        aria-label={`Informar lotação do veículo ${vehicleId}`}
        className="mt-2 grid grid-cols-3 gap-1.5"
      >
        {CROWDING_LEVELS.map((level) => {
          const label = crowdingLabel(level);
          const isSending = busyLevel === level;
          return (
            <button
              key={level}
              type="button"
              disabled={voteDisabled}
              aria-busy={isSending || undefined}
              aria-label={`Informar ônibus ${label.toLowerCase()} (veículo ${vehicleId})`}
              onClick={() => void submit(level)}
              className={cn(
                "glass-interactive flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1.5 text-xs font-semibold leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                LEVEL_BUTTON_CLASSES[level],
              )}
            >
              <CrowdingBars level={level} />
              <span>{isSending ? "Enviando…" : label}</span>
            </button>
          );
        })}
      </div>
      {TURNSTILE_ENABLED && (
        <TurnstileWidget
          action="crowding"
          onToken={handleTurnstileToken}
          resetKey={resetKey}
          onError={setTurnstileError}
        />
      )}
      {TURNSTILE_ENABLED && !token && !turnstileError && (
        <p className="mt-2 text-xs text-foreground/75">
          Verificando segurança…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );

  if (variant === "card") {
    return (
      <div
        className={cn(
          "mt-2.5 rounded-2xl border border-foreground/15 bg-background/50 px-3",
          className,
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={
            activeCrowding
              ? `Informar lotação do veículo ${vehicleId}. Atual: ${crowdingLabel(activeCrowding.level)}, ${crowdingAgeLabel(activeCrowding, now)}`
              : `Informar lotação do veículo ${vehicleId}`
          }
          onClick={toggleOpen}
          className="glass-interactive flex min-h-11 w-full flex-wrap items-center gap-2 rounded-xl py-1.5 text-left text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="inline-flex items-center gap-1.5">
            <Users className="h-4 w-4 shrink-0" aria-hidden />
            <span>Lotação</span>
          </span>
          {activeCrowding ? (
            <CrowdingBadge
              crowding={activeCrowding}
              now={now}
              showReports
            />
          ) : (
            <span className="text-[11px] font-medium text-foreground/70">
              Informar
            </span>
          )}
          <ChevronDown
            className={cn(
              "ml-auto h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </button>
        {confirmation && !open && (
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-1.5 pb-2.5 text-xs font-semibold text-foreground"
          >
            <Check
              className="h-3.5 w-3.5 shrink-0 text-amber-900 dark:text-cta"
              aria-hidden
            />
            <span>{confirmation}</span>
          </p>
        )}
        {reportPicker}
      </div>
    );
  }

  return (
    <div className={cn("mt-1.5", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        {activeCrowding && (
          <CrowdingBadge crowding={activeCrowding} now={now} />
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-label={`Informar lotação do ônibus ${vehicleId}`}
          onClick={toggleOpen}
          className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Users className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>Informar lotação</span>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </button>
      </div>
      {confirmation && !open && (
        <p
          role="status"
          aria-live="polite"
          className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold text-foreground"
        >
          <Check
            className="h-3.5 w-3.5 shrink-0 text-amber-900 dark:text-cta"
            aria-hidden
          />
          <span>{confirmation}</span>
        </p>
      )}
      {reportPicker}
    </div>
  );
}
