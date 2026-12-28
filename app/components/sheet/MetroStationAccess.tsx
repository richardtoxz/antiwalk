"use client";

import { useMemo, useState } from "react";
import { Accessibility, ChevronDown, Compass, DoorOpen, MapPin } from "lucide-react";
import { distanceMeters } from "@/lib/geo/route-geometry";
import { usePassiveKnownLocation } from "@/lib/hooks/known-location";
import {
  entranceDisplayName,
  findNearestEntrance,
  formatEntranceDistance,
  parseInfrastructureSource,
  parseStationEntrances,
  parseStationServices,
  summarizeStationEntrances,
  wheelchairAccessLabel,
} from "@/lib/transport/infrastructure";
import type { MetroStation, WheelchairAccess } from "@/lib/transport/types";
import { cn } from "@/lib/utils";

const COMPACT_ENTRANCES_LIMIT = 3;

function wheelchairChipClass(wheelchair: WheelchairAccess): string {
  switch (wheelchair) {
    case "yes":
      return "border-emerald-700/30 bg-emerald-500/15 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200";
    case "limited":
      return "border-amber-700/35 bg-amber-500/15 text-amber-950 dark:border-amber-300/35 dark:bg-amber-400/15 dark:text-amber-200";
    case "no":
      return "border-border/80 bg-foreground/[0.06] text-foreground/75 dark:bg-white/[0.08]";
  }
}

export interface MetroStationAccessProps {
  stationCode: string;
  station: MetroStation;
  onFocusEntrance?: (lat: number, lng: number) => void;
}

export default function MetroStationAccess({
  stationCode,
  station,
  onFocusEntrance,
}: MetroStationAccessProps) {
  const knownLocation = usePassiveKnownLocation();
  const [expandedStationCode, setExpandedStationCode] = useState<string | null>(
    null,
  );

  const entrances = useMemo(
    () => parseStationEntrances(station.entrances),
    [station.entrances],
  );
  const services = useMemo(
    () => parseStationServices(station.services),
    [station.services],
  );
  const source = useMemo(
    () => parseInfrastructureSource(station.source),
    [station.source],
  );
  const summary = useMemo(
    () => summarizeStationEntrances(entrances),
    [entrances],
  );
  const nearest = useMemo(
    () => findNearestEntrance(entrances, knownLocation),
    [entrances, knownLocation],
  );

  if (entrances.length === 0 && services.length === 0) {
    return null;
  }

  const showAll = expandedStationCode === stationCode;
  const visibleEntrances = showAll
    ? entrances
    : entrances.slice(0, COMPACT_ENTRANCES_LIMIT);
  const hasMoreEntrances = entrances.length > COMPACT_ENTRANCES_LIMIT;

  const nearestLabel = nearest
    ? entranceDisplayName(nearest.entrance, nearest.index, entrances)
    : null;

  return (
    <div className="mt-4 space-y-3">
      {entrances.length > 0 && (
        <section
          aria-label="Acessos da estação"
          className="glass-card rounded-[1.25rem] p-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <DoorOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Acessos</span>
            </h3>
            <span className="text-xs font-medium tabular-nums text-foreground/75">
              {summary.countLabel}
            </span>
          </div>

          {summary.wheelchairSummary && (
            <p
              className={cn(
                "mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                summary.wheelchairYes > 0
                  ? wheelchairChipClass("yes")
                  : summary.wheelchairLimited > 0
                    ? wheelchairChipClass("limited")
                    : wheelchairChipClass("no"),
              )}
            >
              <Accessibility className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{summary.wheelchairSummary}</span>
            </p>
          )}

          {nearest && nearestLabel && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-foreground/15 bg-foreground/[0.04] px-2.5 py-2 dark:bg-white/[0.06]">
              <div className="min-w-0 flex-1">
                <p className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-foreground/75">
                  <Compass className="h-3 w-3 shrink-0" aria-hidden />
                  <span>
                    Mais próximo ·{" "}
                    {formatEntranceDistance(nearest.distanceMeters)}
                  </span>
                </p>
                <p
                  className="mt-0.5 truncate text-xs font-semibold text-foreground"
                  title={nearestLabel}
                >
                  {nearestLabel}
                </p>
              </div>
              {onFocusEntrance && (
                <button
                  type="button"
                  onClick={() =>
                    onFocusEntrance(nearest.entrance.lat, nearest.entrance.lng)
                  }
                  aria-label={`Centralizar mapa no acesso mais próximo: ${nearestLabel}`}
                  className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>Ver no mapa</span>
                </button>
              )}
            </div>
          )}

          <ul className="mt-2.5 space-y-1.5" aria-label="Lista de acessos">
            {visibleEntrances.map((entrance, index) => {
              const label = entranceDisplayName(entrance, index, entrances);
              const wheelchairText = wheelchairAccessLabel(entrance.wheelchair);
              const distLabel = knownLocation
                ? formatEntranceDistance(
                    distanceMeters(
                      [knownLocation.lng, knownLocation.lat],
                      [entrance.lng, entrance.lat],
                    ),
                  )
                : "";
              const isNearest = nearest?.entrance.osmNodeId === entrance.osmNodeId;

              const inner = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-foreground">
                      {label}
                    </span>
                    {(wheelchairText || distLabel || isNearest) && (
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        {wheelchairText && entrance.wheelchair && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                              wheelchairChipClass(entrance.wheelchair),
                            )}
                          >
                            {entrance.wheelchair !== "no" && (
                              <Accessibility
                                className="h-3 w-3 shrink-0"
                                aria-hidden
                              />
                            )}
                            <span>{wheelchairText}</span>
                          </span>
                        )}
                        {isNearest && (
                          <span className="inline-flex items-center rounded-full bg-cta/20 px-2 py-0.5 text-[10px] font-semibold text-foreground">
                            Mais próximo
                          </span>
                        )}
                        {distLabel && (
                          <span className="text-[11px] font-medium tabular-nums text-foreground/75">
                            {distLabel}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  {onFocusEntrance && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-foreground/75">
                      <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span>Mapa</span>
                    </span>
                  )}
                </>
              );

              return (
                <li key={entrance.osmNodeId}>
                  {onFocusEntrance ? (
                    <button
                      type="button"
                      onClick={() => onFocusEntrance(entrance.lat, entrance.lng)}
                      aria-label={`Centralizar mapa em ${label}${wheelchairText ? `, ${wheelchairText}` : ""}`}
                      className="glass-interactive flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/50 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {inner}
                    </button>
                  ) : (
                    <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/50 px-2.5 py-2">
                      {inner}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {hasMoreEntrances && (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() =>
                setExpandedStationCode(showAll ? null : stationCode)
              }
              className="glass-pill glass-interactive mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>
                {showAll
                  ? "Mostrar menos acessos"
                  : `Ver todos os ${entrances.length} acessos`}
              </span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none",
                  showAll && "rotate-180",
                )}
                aria-hidden
              />
            </button>
          )}

          {source && (
            <p className="mt-2.5 text-[11px] text-foreground/70">
              Acessos:{" "}
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-sm underline decoration-foreground/40 underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {source.attribution}
              </a>
            </p>
          )}
        </section>
      )}

      {services.length > 0 && (
        <section
          aria-label="Serviços na estação"
          className="glass-card rounded-[1.25rem] p-3"
        >
          <h3 className="text-xs font-semibold text-foreground/75">
            Serviços na estação
          </h3>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {services.map((service) => (
              <li
                key={service}
                className="rounded-full bg-foreground/[0.06] px-2.5 py-1 text-[11px] font-medium text-foreground/85 dark:bg-white/[0.08]"
              >
                {service}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
