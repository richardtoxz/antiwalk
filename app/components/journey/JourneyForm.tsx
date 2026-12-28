"use client";

import { useSyncExternalStore } from "react";
import {
  ArrowDownUp,
  Bike,
  Briefcase,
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
} from "@/lib/navigation/recent-journeys";
import {
  readSavedPlaces,
  readSavedPlacesOnServer,
  subscribeSavedPlaces,
} from "@/lib/navigation/saved-places";
import type { Place } from "@/lib/transport/journeys";
import { cn } from "@/lib/utils";
import TurnstileWidget, { TURNSTILE_ENABLED } from "../TurnstileWidget";
import DepartureTimePicker, {
  isJourneyTimeWithinBackendWindow,
  type JourneyTimeMode,
} from "./DepartureTimePicker";
import PlacePicker from "./PlacePicker";

const WALK_OPTIONS = [
  { value: 400, label: "Pouco", hint: "até 400 m" },
  { value: 800, label: "Normal", hint: "até 800 m" },
  { value: 1500, label: "Mais opções", hint: "até 1,5 km" },
] as const;

const CARD_SURFACE =
  "glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card";

export interface JourneyFormProps {
  origin: Place | null;
  destination: Place | null;
  maxWalk: number;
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
  isSubmitting: boolean;
  turnstileToken: string;
  turnstileResetKey: number;
  turnstileError: string | null;
  onOriginChange: (place: Place | null) => void;
  onDestinationChange: (place: Place | null) => void;
  onSwap: () => void;
  onPickOrigin: () => void;
  onPickDestination: () => void;
  onMaxWalkChange: (walk: number) => void;
  onTimeChange: (mode: JourneyTimeMode, targetTime: string | null) => void;
  onIncludeBikeChange: (includeBike: boolean) => void;
  onTurnstileToken: (token: string) => void;
  onTurnstileError: (message: string) => void;
  onSubmit: () => void;
}

export default function JourneyForm({
  origin,
  destination,
  maxWalk,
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
  isSubmitting,
  turnstileToken,
  turnstileResetKey,
  turnstileError,
  onOriginChange,
  onDestinationChange,
  onSwap,
  onPickOrigin,
  onPickDestination,
  onMaxWalkChange,
  onTimeChange,
  onIncludeBikeChange,
  onTurnstileToken,
  onTurnstileError,
  onSubmit,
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
    !autoLocating &&
    (!TURNSTILE_ENABLED || Boolean(turnstileToken));

  const applySavedShortcut = (place: Place) => {
    const isCurrentDest =
      destination &&
      destination.lat === place.lat &&
      destination.lng === place.lng;
    if (isCurrentDest) {
      onOriginChange(place);
    } else {
      onDestinationChange(place);
    }
  };

  return (
    <>
      {(savedPlaces.home || savedPlaces.work) && (
        <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="Atalhos rápidos de destino">
          {savedPlaces.home && (
            <button
              type="button"
              onClick={() => applySavedShortcut(savedPlaces.home!)}
              className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Home className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Ir para Casa</span>
            </button>
          )}
          {savedPlaces.work && (
            <button
              type="button"
              onClick={() => applySavedShortcut(savedPlaces.work!)}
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
          <div className="flex items-center gap-2 py-2">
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

      {autoLocateError && (
        <p
          role="alert"
          className="mt-2.5 rounded-xl border border-amber-700/25 bg-amber-500/15 px-3 py-2 text-xs font-medium leading-relaxed text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200"
        >
          {autoLocateError}
        </p>
      )}

      {disconnected && (
        <p
          role="status"
          className={cn(
            CARD_SURFACE,
            "mt-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground",
          )}
        >
          O cálculo de rotas depende do servidor, que está sem conexão agora.
          Você ainda pode marcar origem e destino no mapa; as opções aparecem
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
                  onClick={() => {
                    onOriginChange(item.origin);
                    onDestinationChange(item.destination);
                  }}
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

      <DepartureTimePicker
        temporalPlanning={temporalPlanning}
        timeMode={timeMode}
        targetTime={targetTime}
        onChange={onTimeChange}
        now={now}
      />

      <fieldset className="mt-4">
        <legend className="text-xs font-semibold text-foreground/85">
          Caminhada máxima por trecho
        </legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {WALK_OPTIONS.map((option) => {
            const selected = maxWalk === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() => onMaxWalkChange(option.value)}
                className={cn(
                  "glass-interactive flex min-h-12 flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center leading-tight transition-colors sm:px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  selected
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : cn(
                        CARD_SURFACE,
                        "rounded-xl text-foreground hover:bg-card/85",
                      ),
                )}
              >
                <span className="text-[13px] font-semibold sm:text-sm">
                  {option.label}
                </span>
                <span
                  className={cn(
                    "mt-0.5 text-[11px] tabular-nums sm:text-xs",
                    selected
                      ? "text-primary-foreground/85"
                      : "text-foreground/75",
                  )}
                >
                  {option.hint}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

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

      <TurnstileWidget
        action="journeys"
        onToken={onTurnstileToken}
        resetKey={turnstileResetKey}
        onError={onTurnstileError}
      />
      {TURNSTILE_ENABLED && !turnstileToken && !turnstileError && (
        <p className="mt-2 text-xs text-foreground/80">
          Verificando segurança…
        </p>
      )}

      <button
        type="button"
        disabled={!canSubmit}
        onClick={onSubmit}
        className="glass-interactive mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-base font-semibold text-primary-foreground shadow-sm disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {(isSubmitting || autoLocating) && (
          <Loader2
            className="h-4 w-4 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
        )}
        <span>
          {autoLocating
            ? "Localizando sua origem…"
            : isSubmitting
              ? "Buscando rotas…"
              : "Mostrar melhores rotas"}
        </span>
      </button>

      {(!origin || !destination) && !autoLocating && (
        <p className="mt-2 text-xs leading-relaxed text-foreground/80">
          Escolha a origem e o destino para comparar as melhores rotas.
        </p>
      )}
    </>
  );
}
