"use client";

import { useState, useSyncExternalStore } from "react";
import {
  ArrowDownUp,
  Bike,
  Briefcase,
  ChevronDown,
  Clock,
  History,
  Home,
  Loader2,
  X,
} from "lucide-react";
import {
  readRecentJourneys,
  readRecentJourneysOnServer,
  removeRecentJourney,
  subscribeRecentJourneys,
  type RecentJourney,
} from "@/lib/navigation/recent-journeys";
import {
  readSavedPlaces,
  readSavedPlacesOnServer,
  subscribeSavedPlaces,
} from "@/lib/navigation/saved-places";
import { clockWithDay, type Place } from "@/lib/transport/journeys";
import { cn } from "@/lib/utils";
import DepartureTimePicker, {
  isJourneyTimeWithinBackendWindow,
  type JourneyTimeMode,
} from "./DepartureTimePicker";
import PlacePicker from "./PlacePicker";

const CARD_SURFACE =
  "glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card";

export interface JourneyFormProps {
  origin: Place | null;
  destination: Place | null;
  temporalPlanning: boolean;
  timeMode: JourneyTimeMode;
  targetTime: string | null;
  includeBike: boolean;
  now?: number;
  addressesEnabled: boolean;
  addressesExplicitlyDisabled: boolean;
  disconnected: boolean;
  autoLocating: boolean;
  autoLocateError: string | null;
  onRetryLocation: () => void;
  isSubmitting: boolean;
  /** The search waits for the security check. */
  waiting: boolean;
  onOriginChange: (place: Place | null) => void;
  onDestinationChange: (place: Place | null) => void;
  onRecent: (journey: RecentJourney) => void;
  onSwap: () => void;
  onPickOrigin: () => void;
  onPickDestination: () => void;
  onTimeChange: (mode: JourneyTimeMode, targetTime: string | null) => void;
  onIncludeBikeChange: (includeBike: boolean) => void;
  onSubmit: () => void;
  /** The search starts by itself once both ends are known. */
  automatic: boolean;
}

export default function JourneyForm({
  origin,
  destination,
  temporalPlanning,
  timeMode,
  targetTime,
  includeBike,
  now = 0,
  addressesEnabled,
  addressesExplicitlyDisabled,
  disconnected,
  autoLocating,
  autoLocateError,
  onRetryLocation,
  isSubmitting,
  waiting,
  onOriginChange,
  onDestinationChange,
  onRecent,
  onSwap,
  onPickOrigin,
  onPickDestination,
  onTimeChange,
  onIncludeBikeChange,
  onSubmit,
  automatic,
}: JourneyFormProps) {
  const savedPlaces = useSyncExternalStore(
    subscribeSavedPlaces,
    readSavedPlaces,
    readSavedPlacesOnServer,
  );
  const recentJourneys = useSyncExternalStore(
    subscribeRecentJourneys,
    readRecentJourneys,
    readRecentJourneysOnServer,
  );
  const effectiveTimeMode: JourneyTimeMode =
    !temporalPlanning && timeMode === "arrive" ? "depart" : timeMode;
  const timeValid = isJourneyTimeWithinBackendWindow(
    effectiveTimeMode,
    targetTime,
    now,
  );
  const canSubmit =
    Boolean(origin && destination) &&
    timeValid &&
    !isSubmitting &&
    !waiting &&
    !autoLocating;
  // On phones, what almost everyone leaves as it is takes one row.
  const [moreOpen, setMoreOpen] = useState(false);
  const timeSummary =
    effectiveTimeMode === "now" || !targetTime
      ? "Sair agora"
      : `${effectiveTimeMode === "arrive" ? "Chegar até" : "Sair às"} ${clockWithDay(targetTime, now)}`;

  return (
    <>
      {/* First, so that the keyboard of the field to fill does not cover it. */}
      {autoLocateError && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-amber-700/25 bg-amber-500/15 px-3 py-2.5 text-xs font-medium leading-relaxed text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200"
        >
          <p>{autoLocateError}</p>
          <button
            type="button"
            onClick={onRetryLocation}
            className="glass-interactive mt-2 inline-flex min-h-11 items-center rounded-xl border border-current px-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Tentar de novo
          </button>
        </div>
      )}
      {(savedPlaces.home || savedPlaces.work) && (
        <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="Atalhos rápidos de destino">
          {savedPlaces.home && (
            <button
              type="button"
              onClick={() => onDestinationChange(savedPlaces.home)}
              className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Home className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Ir para Casa</span>
            </button>
          )}
          {savedPlaces.work && (
            <button
              type="button"
              onClick={() => onDestinationChange(savedPlaces.work)}
              className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Briefcase className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Ir para Trabalho</span>
            </button>
          )}
        </div>
      )}
      <div
        className={cn(
          CARD_SURFACE,
          "rounded-[1.25rem] p-3 transition-colors focus-within:border-foreground/35",
        )}
      >
        <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2.5">
          <div className="flex flex-col items-center" aria-hidden="true">
            <span className="mt-[2.375rem] h-3 w-3 shrink-0 rounded-full border-2 border-foreground bg-background" />
            <span className="mt-1.5 w-0 flex-1 border-l-2 border-dotted border-foreground/35" />
          </div>
          <div className="min-w-0">
            <PlacePicker
              id="journey-origin"
              label="De onde você sai?"
              mapButtonLabel="Escolher origem no mapa"
              value={origin}
              onChange={onOriginChange}
              onMap={onPickOrigin}
              addressesEnabled={addressesEnabled}
              showCurrentLocation
            />
          </div>

          <div className="flex justify-center" aria-hidden="true">
            <span className="h-full w-0 border-l-2 border-dotted border-foreground/35" />
          </div>
          <div className="flex items-center gap-2 py-1 md:py-2">
            <div className="h-px flex-1 bg-foreground/15" aria-hidden="true" />
            <button
              type="button"
              aria-label="Inverter origem e destino"
              disabled={!origin && !destination}
              onClick={onSwap}
              className="glass-pill glass-interactive touch-target inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-foreground disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <ArrowDownUp className="h-4 w-4 shrink-0" aria-hidden />
              <span>Inverter</span>
            </button>
          </div>

          <div className="flex flex-col items-center" aria-hidden="true">
            <span className="h-[2.375rem] w-0 border-l-2 border-dotted border-foreground/35" />
            <span className="h-3 w-3 shrink-0 rounded-full bg-cta ring-4 ring-cta/25" />
          </div>
          <div className="min-w-0">
            <PlacePicker
              id="journey-destination"
              label="Para onde vai?"
              mapButtonLabel="Escolher destino no mapa"
              value={destination}
              onChange={onDestinationChange}
              onMap={onPickDestination}
              addressesEnabled={addressesEnabled}
            />
          </div>
        </div>
      </div>

      {disconnected && (
        <p
          role="status"
          className={cn(
            CARD_SURFACE,
            "mt-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground",
          )}
        >
          O cálculo de rotas depende do servidor, que está sem conexão agora.
          Você ainda pode marcar origem e destino no mapa e buscar as rotas
          quando a conexão voltar.
        </p>
      )}

      {addressesExplicitlyDisabled && (
        <p className="mt-2.5 text-xs leading-relaxed text-foreground/80">
          A busca de endereços está indisponível. Paradas, estações e a escolha
          no mapa continuam funcionando.
        </p>
      )}

      {(!origin || !destination) && recentJourneys.length > 0 && (
        <section className="mt-3.5" aria-label="Rotas recentes">
          <h3 className="text-xs font-semibold text-foreground/85">
            Rotas recentes
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {recentJourneys.map((item) => (
              <li
                key={item.id}
                className="glass-pill inline-flex max-w-full items-center overflow-hidden rounded-full border border-foreground/15"
              >
                <button
                  type="button"
                  onClick={() => onRecent(item)}
                  className="glass-interactive inline-flex min-h-11 min-w-0 items-center gap-1.5 pl-3 pr-2 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                >
                  <History
                    className="h-3.5 w-3.5 shrink-0 text-foreground/70"
                    aria-hidden
                  />
                  <span className="max-w-[9.5rem] truncate">
                    {item.origin.name}
                  </span>
                  <span className="shrink-0 text-foreground/60" aria-hidden>
                    →
                  </span>
                  <span className="max-w-[9.5rem] truncate">
                    {item.destination.name}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => removeRecentJourney(item.id)}
                  aria-label={`Remover rota recente de ${item.origin.name} para ${item.destination.name}`}
                  className="glass-interactive flex h-11 w-9 shrink-0 items-center justify-center border-l border-foreground/12 text-foreground/65 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        aria-expanded={moreOpen}
        aria-controls="journey-more"
        onClick={() => setMoreOpen(!moreOpen)}
        className={cn(
          CARD_SURFACE,
          "glass-interactive mt-3 flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-3.5 text-left text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden",
        )}
      >
        <Clock className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {timeSummary}
          {temporalPlanning && (includeBike ? " · com bicicleta" : " · sem bicicleta")}
        </span>
        <span className="text-xs text-foreground/80">{moreOpen ? "Fechar" : "Mudar"}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0", moreOpen && "rotate-180")} aria-hidden />
      </button>

      <div id="journey-more" className={moreOpen ? undefined : "max-md:hidden"}>
      <DepartureTimePicker
        temporalPlanning={temporalPlanning}
        timeMode={timeMode}
        targetTime={targetTime}
        onChange={onTimeChange}
        now={now}
      />

      {temporalPlanning && (
        <div className={cn(CARD_SURFACE, "mt-4 rounded-[1.25rem] p-1")}>
          <button
            type="button"
            role="switch"
            aria-checked={includeBike}
            onClick={() => onIncludeBikeChange(!includeBike)}
            className="glass-interactive flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-700/15 text-teal-800 dark:bg-teal-400/15 dark:text-teal-300">
                <Bike className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-foreground sm:text-sm">
                  Incluir Bike Brasília
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-foreground/75">
                  {includeBike
                    ? "Combina estações disponíveis agora · aluguel à parte"
                    : "Combinar bicicleta compartilhada com ônibus e metrô"}
                </span>
              </span>
            </span>
            <span
              aria-hidden
              data-state={includeBike ? "checked" : "unchecked"}
              className="glass-switch pointer-events-none shrink-0"
            >
              <span className="glass-switch-thumb" />
            </span>
          </button>
        </div>
      )}

      </div>

      <button
        type="button"
        disabled={!canSubmit}
        onClick={onSubmit}
        className="glass-interactive mt-4 max-md:sticky max-md:bottom-2 max-md:z-10 max-md:disabled:bg-muted max-md:disabled:text-muted-foreground max-md:disabled:opacity-100 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-base font-semibold text-primary-foreground shadow-sm disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {(isSubmitting || waiting || autoLocating) && (
          <Loader2
            className="h-4 w-4 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
        )}
        <span>
          {autoLocating
            ? "Localizando sua origem…"
            : isSubmitting || waiting
              ? "Buscando rotas…"
              : "Ver rota"}
        </span>
      </button>

      {(!origin || !destination) && !autoLocating && (
        <p className="mt-2 text-xs leading-relaxed text-foreground/80">
          Escolha {destination ? "de onde você sai" : "o destino"} {automatic ? "e as rotas aparecem no mapa." : "e toque em Ver rota."}
        </p>
      )}
    </>
  );
}
