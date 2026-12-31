"use client";

import { lazy, Suspense, useEffect } from "react";
import { BusFront, MapPin, X } from "lucide-react";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import type { JourneyOption, Place } from "@/lib/transport/journeys";
import type { OwnRide } from "@/lib/transport/rides";
import { useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import ConnectionBanner, { useConnection } from "../ConnectionBanner";
import RidePanel, { type RideCandidate, type RidePanelProps } from "../RidePanel";
import { ServiceAlertBanner } from "../ServiceAlerts";
import JourneyGuide from "./JourneyGuide";
import MapLayersMenu from "./MapLayersMenu";
import type {
  BikeStationFilter,
  MobilityLayerKey,
  MobilityLayersState,
  MobilityLayerStatus,
} from "./useMobilityMapLayers";
import type { JourneyStage } from "@/lib/navigation/journey-map";
import type { SnapPoint } from "../sheet/useDraggableSheet";
import type { PickingTarget, PlannerView } from "./useTransitSelection";

const loadJourneyPanel = () => import("../JourneyPanel");
const JourneyPanel = lazy(loadJourneyPanel);

const FLOATING_CARD =
  "glass-panel-dense fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 right-3 z-30 rounded-[1.5rem] text-foreground md:left-[472px] md:right-auto md:top-4 md:w-88 md:max-w-[calc(100vw-488px)] lg:left-[512px] lg:max-w-[calc(100vw-528px)]";

function RidePanelWithClock(props: Omit<RidePanelProps, "now">) {
  return <RidePanel {...props} now={useVisibleClock()} />;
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
  /** Whether a full panel, such as Salvos, takes the place of the map on phones. */
  panelOverMap: boolean;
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
  /** On phones the card of the route is the only one over the map, unless something else opened. */
  phone: boolean;
  guideAside: boolean;
  onGuideAside: (aside: boolean) => void;
  onRouteCardSnap: (snap: SnapPoint) => void;
  onJourneyStage: (stage: JourneyStage) => void;
  onOtherRoutes: () => void;
  onAlightAlert: (busKey: string, stopId: number) => boolean;
  onClearJourney: () => void;
  plannerMounted: boolean;
  plannerOpen: boolean;
  plannerView: PlannerView;
  onPlannerView: (view: PlannerView) => void;
  onPlan: () => void;
  onPreviewJourney: (option: JourneyOption | null) => void;
  origin: Place | null;
  destination: Place | null;
  autoPlanKey: number;
  searched: boolean;
  onOrigin: (place: Place | null) => void;
  onDestination: (place: Place | null) => void;
  onClosePlanner: () => void;
  onSelectJourney: (option: JourneyOption) => void;
  onPickJourneyField: (field: "origin" | "destination") => void;
  onOpenStop: (stop: FavoriteStop) => void;
}

export default function ShellOverlays({
  isOpenExplore,
  panelOverMap,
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
  phone,
  guideAside,
  onGuideAside,
  onRouteCardSnap,
  onJourneyStage,
  onOtherRoutes,
  onAlightAlert,
  onClearJourney,
  plannerMounted,
  plannerOpen,
  plannerView,
  onPlannerView,
  onPlan,
  onPreviewJourney,
  origin,
  destination,
  autoPlanKey,
  searched,
  onOrigin,
  onDestination,
  onClosePlanner,
  onSelectJourney,
  onPickJourneyField,
  onOpenStop,
}: ShellOverlaysProps) {
  useEffect(() => {
    // Fetched soon after the start, so the planner also opens offline or after a deploy removed the file.
    const timer = setTimeout(() => void loadJourneyPanel().catch(() => undefined), 3000);
    return () => clearTimeout(timer);
  }, []);
  const disconnected = useConnection().status !== "online";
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
            "glass-pill glass-interactive fixed bottom-[calc(258px+env(safe-area-inset-bottom,0px))] right-[calc(max(12px,env(safe-area-inset-right,0px))+10px)] z-20 h-[46px] w-[46px] items-center justify-center rounded-full shadow-[var(--glass-specular),inset_0_0_0_1px_var(--glass-border),var(--glass-shadow)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-[calc(186px+env(safe-area-inset-bottom,0px))] max-md:[@media(max-height:30rem)]:bottom-[calc(102px+env(safe-area-inset-bottom,0px))] max-md:[@media(max-height:30rem)]:right-[calc(max(12px,env(safe-area-inset-right,0px))+66px)]",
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
        <div className={plannerOpen || panelOverMap ? "max-md:invisible max-md:pointer-events-none" : undefined}>
          <RidePanelWithClock
            candidate={rideCandidate}
            own={ownRide}
            hasGuide={journey !== null}
            onCloseCandidate={onCloseRideCandidate}
          />
        </div>
      )}

      {journey && !picking && !plannerOpen && !rideCandidate && !ownRide && !(phone && panelOverMap) && (
        <JourneyGuide
          journey={journey}
          origin={origin}
          destination={destination}
          className={FLOATING_CARD}
          phone={phone}
          aside={guideAside}
          onAside={onGuideAside}
          onSnap={onRouteCardSnap}
          onStage={onJourneyStage}
          onOtherRoutes={onOtherRoutes}
          onAlightAlert={onAlightAlert}
          onClose={onClearJourney}
        />
      )}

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
              view={plannerView}
              onView={onPlannerView}
              onPlan={onPlan}
              onPreview={onPreviewJourney}
              onSnap={onRouteCardSnap}
              resume={journey !== null}
              origin={origin}
              destination={destination}
              autoPlanKey={autoPlanKey}
              searched={searched}
              onOrigin={onOrigin}
              onDestination={onDestination}
              onClose={onClosePlanner}
              onSelect={onSelectJourney}
              onPick={onPickJourneyField}
              onOpenStop={onOpenStop}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}
