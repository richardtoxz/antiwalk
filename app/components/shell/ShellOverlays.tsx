"use client";

import { lazy, Suspense, useEffect } from "react";
import { Bike, BusFront, Check, MapPin, Share2, X } from "lucide-react";
import {
  formatDistanceMeters,
  getOptionBikeMeters,
  getOptionDepartureAt,
  summarizeJourneyFare,
} from "@/lib/navigation/journey-fare";
import { shareJourneyOption } from "@/lib/navigation/journey-share";
import { localTime, type JourneyOption, type Place } from "@/lib/transport/journeys";
import type { OwnRide } from "@/lib/transport/rides";
import { useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import ConnectionBanner, { useConnection } from "../ConnectionBanner";
import RidePanel, { type RideCandidate } from "../RidePanel";
import { ServiceAlertBanner } from "../ServiceAlerts";
import { useTransientStatus } from "../sheet/useTransientStatus";
import MapLayersMenu from "./MapLayersMenu";
import type {
  BikeStationFilter,
  MobilityLayerKey,
  MobilityLayersState,
  MobilityLayerStatus,
} from "./useMobilityMapLayers";
import type { PickingTarget } from "./useTransitSelection";

const loadJourneyPanel = () => import("../JourneyPanel");
const JourneyPanel = lazy(loadJourneyPanel);

const FLOATING_CARD =
  "glass-panel-dense fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 right-3 z-30 rounded-[1.5rem] text-foreground md:left-[472px] md:right-auto md:top-4 md:w-88 md:max-w-[calc(100vw-488px)] lg:left-[512px] lg:max-w-[calc(100vw-528px)]";

function RidePanelWithClock({
  candidate,
  own,
  onCloseCandidate,
}: {
  candidate: RideCandidate | null;
  own: OwnRide | null;
  onCloseCandidate: () => void;
}) {
  const now = useVisibleClock();
  return <RidePanel candidate={candidate} own={own} now={now} onCloseCandidate={onCloseCandidate} />;
}

function pickingPromptText(target: PickingTarget): string {
  switch (target) {
    case "origin":
      return "Toque no mapa para marcar a origem";
    case "destination":
      return "Toque no mapa para marcar o destino";
    case "saved-home":
      return "Toque no mapa para salvar sua Casa";
    case "saved-work":
      return "Toque no mapa para salvar seu Trabalho";
  }
}

export interface ShellOverlaysProps {
  isOpenExplore: boolean;
  isNearbyActive: boolean;
  onToggleNearby: () => void;
  mobilityLayers: MobilityLayersState;
  bikeFilter: BikeStationFilter;
  mobilityLayerStatus: Record<MobilityLayerKey, MobilityLayerStatus>;
  onToggleMobilityLayer: (key: MobilityLayerKey) => void;
  onChangeBikeFilter: (filter: BikeStationFilter) => void;
  onClearMobilityLayers: () => void;
  picking: PickingTarget | null;
  onCancelPicking: () => void;
  rideCandidate: RideCandidate | null;
  ownRide: OwnRide | null;
  onCloseRideCandidate: () => void;
  journey: JourneyOption | null;
  onOpenPlanner: () => void;
  onClearJourney: () => void;
  plannerMounted: boolean;
  plannerOpen: boolean;
  origin: Place | null;
  destination: Place | null;
  autoPlanKey: number;
  onOrigin: (place: Place | null) => void;
  onDestination: (place: Place | null) => void;
  onClosePlanner: () => void;
  onSelectJourney: (option: JourneyOption) => void;
  onPickJourneyField: (field: "origin" | "destination") => void;
}

export default function ShellOverlays({
  isOpenExplore,
  isNearbyActive,
  onToggleNearby,
  mobilityLayers,
  bikeFilter,
  mobilityLayerStatus,
  onToggleMobilityLayer,
  onChangeBikeFilter,
  onClearMobilityLayers,
  picking,
  onCancelPicking,
  rideCandidate,
  ownRide,
  onCloseRideCandidate,
  journey,
  onOpenPlanner,
  onClearJourney,
  plannerMounted,
  plannerOpen,
  origin,
  destination,
  autoPlanKey,
  onOrigin,
  onDestination,
  onClosePlanner,
  onSelectJourney,
  onPickJourneyField,
}: ShellOverlaysProps) {
  useEffect(() => {
    // Fetched soon after the start, so the planner also opens offline or after a deploy removed the file.
    const timer = setTimeout(() => void loadJourneyPanel().catch(() => undefined), 3000);
    return () => clearTimeout(timer);
  }, []);
  const disconnected = useConnection().status !== "online";
  const { message: journeyShareFeedback, announce: announceJourneyShare } =
    useTransientStatus();

  const handleShareActiveJourney = async () => {
    if (!journey) return;
    const result = await shareJourneyOption(
      journey,
      origin?.name,
      destination?.name,
    );
    if (result === "copied") {
      announceJourneyShare("Resumo copiado!");
    } else if (result === "failed") {
      announceJourneyShare("Não foi possível compartilhar agora.");
    }
  };

  return (
    <>
      {isOpenExplore && disconnected && !plannerOpen && !picking && (
        <aside
          aria-label="Aviso de conexão"
          className="fixed left-3 right-3 top-[calc(max(1rem,env(safe-area-inset-top))+4.25rem)] z-20 md:left-[96px] md:right-auto md:top-[5.5rem] md:w-[360px] lg:w-[400px]"
        >
          <ConnectionBanner className="mb-0" />
        </aside>
      )}

      {!disconnected && !plannerOpen && !picking && !rideCandidate && !ownRide && !journey && (
        <ServiceAlertBanner
          className={cn(
            "fixed left-3 right-3 top-[calc(max(1rem,env(safe-area-inset-top))+4.25rem)] z-20 md:right-auto md:w-[360px]",
            isOpenExplore ? "md:left-[96px] md:top-[5.5rem] lg:w-[400px]" : "md:left-[472px] md:top-4 lg:left-[512px]",
          )}
        />
      )}

      <MapLayersMenu
        layers={mobilityLayers}
        bikeFilter={bikeFilter}
        layerStatus={mobilityLayerStatus}
        onToggleLayer={onToggleMobilityLayer}
        onChangeBikeFilter={onChangeBikeFilter}
        onClearAll={onClearMobilityLayers}
        isOpenExplore={isOpenExplore}
        hidden={plannerOpen || Boolean(picking)}
      />

      {!plannerOpen && !picking && (
        <button
          type="button"
          onClick={onToggleNearby}
          aria-label="Paradas perto de mim"
          title="Paradas perto de mim"
          aria-pressed={isNearbyActive}
          className={cn(
            "glass-pill glass-interactive fixed bottom-[calc(258px+env(safe-area-inset-bottom,0px))] right-[calc(max(12px,env(safe-area-inset-right,0px))+10px)] z-20 h-[46px] w-[46px] items-center justify-center rounded-full shadow-[var(--glass-specular),inset_0_0_0_1px_var(--glass-border),var(--glass-shadow)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-[calc(186px+env(safe-area-inset-bottom,0px))]",
            isOpenExplore ? "flex" : "hidden md:flex",
            isNearbyActive
              ? "bg-white/80 text-foreground ring-2 ring-foreground/25 dark:bg-white/20 dark:ring-white/35"
              : "text-foreground",
          )}
        >
          <BusFront className="h-[19px] w-[19px]" strokeWidth={2.1} aria-hidden />
        </button>
      )}

      {picking && (
        <div role="status" className={`${FLOATING_CARD} flex items-center justify-between gap-3 p-3.5`}>
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cta/20 text-foreground">
              <MapPin className="h-4 w-4" aria-hidden />
            </span>
            <p className="text-sm font-medium leading-snug">{pickingPromptText(picking)}</p>
          </div>
          <button
            type="button"
            className="glass-pill glass-interactive flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Cancelar seleção no mapa"
            onClick={onCancelPicking}
          >
            <X className="h-4 w-4" aria-hidden />
            Cancelar
          </button>
        </div>
      )}

      {(rideCandidate || ownRide) && !picking && (
        <div className={plannerOpen ? "max-md:invisible max-md:pointer-events-none" : undefined}>
          <RidePanelWithClock
            candidate={rideCandidate}
            own={ownRide}
            onCloseCandidate={onCloseRideCandidate}
          />
        </div>
      )}

      {journey && !picking && !plannerOpen && !rideCandidate && !ownRide && (() => {
        const dep = getOptionDepartureAt(journey);
        const depClock = dep ? localTime(dep) : null;
        const arrClock = localTime(journey.arrivalAt);
        const bikeMeters = getOptionBikeMeters(journey);
        const fareSummary = summarizeJourneyFare(journey);
        const hasApproxWalk = journey.legs.some(
          (l) => l.mode === "walk" && l.walkingRoute !== "geoapify",
        );
        const hasEstimatedMetro = journey.legs.some(
          (l) => l.mode === "metro" && l.source === "estimated",
        );

        const noticeParts: string[] = [];
        if (hasApproxWalk) {
          noticeParts.push("Há caminhadas aproximadas. Confira os acessos a pé.");
        } else {
          noticeParts.push("Tempos estimados. Os traçados do transporte são aproximados.");
        }
        if (bikeMeters > 0) {
          noticeParts.push("Bike Brasília: trajeto estimado e aluguel à parte.");
        }
        if (hasEstimatedMetro) {
          noticeParts.push("Metrô-DF com grade estimada.");
        }

        return (
          <div role="status" className={`${FLOATING_CARD} p-4 text-sm`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <p className="text-base font-bold leading-snug tabular-nums">
                Percurso de cerca de {journey.durationMinutes} min
              </p>
              {depClock && depClock !== "--:--" && arrClock !== "--:--" && (
                <span className="text-xs font-semibold tabular-nums text-foreground/80">
                  {depClock} → {arrClock}
                </span>
              )}
            </div>

            {(bikeMeters > 0 ||
              fareSummary.formattedFare ||
              fareSummary.vaiDeGraca ||
              fareSummary.integrated) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                {bikeMeters > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                    <Bike className="h-3 w-3 shrink-0" aria-hidden />
                    <span>{formatDistanceMeters(bikeMeters)}</span>
                  </span>
                )}
                {fareSummary.formattedFare && (
                  <span className="font-semibold tabular-nums text-foreground/90">
                    {fareSummary.formattedFare}
                  </span>
                )}
                {fareSummary.vaiDeGraca && (
                  <span className="inline-flex items-center rounded-full border border-emerald-700/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200">
                    Vai de Graça
                  </span>
                )}
                {fareSummary.integrated && (
                  <span className="inline-flex items-center rounded-full border border-sky-700/30 bg-sky-500/12 px-2 py-0.5 text-[11px] font-semibold text-sky-950 dark:border-sky-300/30 dark:bg-sky-400/15 dark:text-sky-200">
                    Integrada
                  </span>
                )}
                {fareSummary.formattedSavings && (
                  <span className="text-[11px] font-semibold tabular-nums text-emerald-900 dark:text-emerald-300">
                    Economia de {fareSummary.formattedSavings}
                  </span>
                )}
              </div>
            )}

            <p className="mt-1 text-xs text-foreground/75">
              {noticeParts.join(" ")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onOpenPlanner}
                className="glass-interactive min-h-11 flex-1 rounded-xl border border-foreground/18 bg-background/60 px-3 text-sm font-semibold text-foreground hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Outras rotas
              </button>
              <button
                type="button"
                onClick={handleShareActiveJourney}
                className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Share2 className="h-4 w-4 shrink-0" aria-hidden />
                <span>Compartilhar</span>
              </button>
              <button
                type="button"
                onClick={onClearJourney}
                className="glass-interactive min-h-11 rounded-xl px-3.5 text-sm font-semibold text-foreground/80 hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Fechar rota
              </button>
            </div>
            {journeyShareFeedback && (
              <p
                role="status"
                aria-live="polite"
                className="glass-pill mt-2 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
              >
                <Check
                  className="h-3.5 w-3.5 shrink-0 text-amber-900 dark:text-cta"
                  aria-hidden
                />
                <span>{journeyShareFeedback}</span>
              </p>
            )}
          </div>
        );
      })()}

      {plannerMounted && (
        <div className={plannerOpen ? undefined : "hidden"}>
          <Suspense
            fallback={
              <div
                role="status"
                aria-label="Abrindo planejador de rotas"
                className="glass-panel-dense fixed inset-0 z-40 flex flex-col gap-4 p-4 safe-top text-foreground md:inset-auto md:bottom-4 md:left-[96px] md:top-4 md:w-[360px] md:rounded-[1.75rem] lg:w-[400px]"
              >
                <div className="flex items-center justify-between pt-2">
                  <div className="skeleton-shimmer h-6 w-36 rounded-lg" />
                  <div className="skeleton-shimmer h-11 w-11 rounded-full" />
                </div>
                <div className="skeleton-shimmer h-28 w-full rounded-[1.25rem]" />
                <div className="grid grid-cols-3 gap-2">
                  <div className="skeleton-shimmer h-12 rounded-xl" />
                  <div className="skeleton-shimmer h-12 rounded-xl" />
                  <div className="skeleton-shimmer h-12 rounded-xl" />
                </div>
                <div className="skeleton-shimmer h-12 w-full rounded-2xl" />
                <span className="sr-only">Abrindo planejador de rotas…</span>
              </div>
            }
          >
            <JourneyPanel
              open={plannerOpen}
              origin={origin}
              destination={destination}
              autoPlanKey={autoPlanKey}
              onOrigin={onOrigin}
              onDestination={onDestination}
              onClose={onClosePlanner}
              onSelect={onSelectJourney}
              onPick={onPickJourneyField}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}
