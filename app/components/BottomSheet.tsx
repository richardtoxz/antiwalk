"use client";

import { useCallback, useState } from "react";
import { X } from "lucide-react";
import type { LngLat } from "@/lib/geo/route-geometry";
import type { BusRenderMode } from "@/lib/map/render-mode";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import { lineSelection, type ToggleFavoriteResult } from "@/lib/navigation/favorites";
import type { SavedPlaceSlot } from "@/lib/navigation/saved-places";
import type { Place } from "@/lib/transport/journeys";
import type { BusDataStatus } from "@/lib/transport/realtime";
import type {
  BusRouteDetailsResponse,
  BusVehicle,
  MetroRealtimeMode,
  MetroScheduleEntry,
  MetroStation,
  MetroTrainsResponse,
  SearchSelection,
  SocketConnectionState,
} from "@/lib/transport/types";
import { cn } from "@/lib/utils";
import type { NavTab } from "./BottomNav";
import ConnectionBanner, { useConnection } from "./ConnectionBanner";
import NearbyPanel from "./NearbyPanel";
import SavedPanel from "./SavedPanel";
import SettingsPanel from "./SettingsPanel";
import BusLineDetailView from "./sheet/BusLineDetailView";
import MetroStationDetailView from "./sheet/MetroStationDetailView";
import SelectionChipBar from "./sheet/SelectionChipBar";
import StopBoardPanel from "./sheet/StopBoardPanel";
import { SNAP_POINTS, useDraggableSheet, useIsDesktop } from "./sheet/useDraggableSheet";

export interface BottomSheetProps {
  selectedStation?: MetroStation;
  isStationsLoading?: boolean;
  selectedPlatform: string | null;
  onSelectPlatform: (platform: string) => void;
  metroTrains?: MetroTrainsResponse;
  metroStatus?: MetroScheduleEntry;
  metroRealtimeMode: MetroRealtimeMode;
  isMetroLoading: boolean;
  metroError: string | null;
  isBusLoading: boolean;
  busError: string | null;
  onRetryBus: () => void;
  busLastUpdate: string | null;
  busStatus?: BusDataStatus;
  busDataQuality?: string;
  now?: number;
  /** What the card over the map is about; a new one lowers the sheet to show it. */
  floatingCard?: object | string | null;
  selectedStopId: number | null;
  onSelectStop: (id: number | null) => void;
  socketState: SocketConnectionState;
  selectedLines: string[];
  focusedLine: string | null;
  onSelectFocusedLine: (line: string | null) => void;
  onRemoveLine: (line: string) => void;
  selectedStationCode: string | null;
  onSelectStationCode: (code: string | null) => void;
  lineDirections: Record<string, number>;
  onChangeLineDirection: (line: string, directionId: number) => void;
  activeBusRoutesData: Record<string, BusRouteDetailsResponse>;
  busVehicles: BusVehicle[];
  busesOtherWay: number;
  onShowVehicle: (vehicleId: string) => void;
  routeLine?: LngLat[];
  selectedStopBoard?: FavoriteStop | null;
  onOpenStopBoard?: (stop: FavoriteStop) => void;
  onCloseStopBoard?: () => void;
  onFocusStopLocation?: (lat: number, lng: number) => void;
  onSelectResult: (result: SearchSelection) => void;
  isRealtimeFallback?: boolean;
  hasCachedRoutes?: boolean;
  busMode?: BusRenderMode;
  onBusModeChange?: (mode: BusRenderMode) => void;
  uses3D?: boolean;
  slow3DActive?: boolean;
  onResetSlow3D?: () => void;
  favorites?: SearchSelection[];
  onToggleFavorite?: (item: SearchSelection) => ToggleFavoriteResult | void;
  onShare?: () => Promise<"shared" | "copied" | "failed">;
  onOpenNearbyLine?: (line: string, stopId?: number, tripId?: number) => void;
  onOpenNearbyStation?: (code: string, name: string) => void;
  onPlanToPlace?: (place: Place) => void;
  onPickSavedPlace?: (slot: SavedPlaceSlot) => void;
  activeTab?: NavTab;
  onChangeTab?: (tab: NavTab) => void;
  nearbyOpen?: boolean;
  onNearbyOpenChange?: (open: boolean) => void;
}

export default function BottomSheet(props: BottomSheetProps) {
  const {
    selectedStation, isStationsLoading = false, selectedPlatform, onSelectPlatform,
    metroTrains, metroStatus, metroRealtimeMode, isMetroLoading, metroError,
    isBusLoading, busError, onRetryBus, busLastUpdate, busStatus, busDataQuality, now,
    floatingCard = null, selectedStopId, onSelectStop, socketState, selectedLines, focusedLine,
    onSelectFocusedLine, onRemoveLine, selectedStationCode, onSelectStationCode,
    lineDirections, onChangeLineDirection, activeBusRoutesData, busVehicles, busesOtherWay, onShowVehicle,
    routeLine, selectedStopBoard = null, onOpenStopBoard, onCloseStopBoard, onFocusStopLocation,
    onSelectResult, isRealtimeFallback = false, hasCachedRoutes = false,
    busMode = "auto", onBusModeChange, uses3D = false, slow3DActive, onResetSlow3D,
    favorites = [], onToggleFavorite, onShare, onOpenNearbyLine, onOpenNearbyStation,
    onPlanToPlace, onPickSavedPlace, activeTab = "explore", onChangeTab,
    nearbyOpen, onNearbyOpenChange,
  } = props;

  const [internalNearbyOpen, setInternalNearbyOpen] = useState(false);
  const isNearbyOpen = nearbyOpen ?? internalNearbyOpen;
  const setNearbyOpen = useCallback(
    (next: boolean) => (onNearbyOpenChange ? onNearbyOpenChange(next) : setInternalNearbyOpen(next)),
    [onNearbyOpenChange],
  );

  const disconnected = useConnection().status !== "online";
  const isDesktop = useIsDesktop();
  const hasSelection =
    focusedLine !== null ||
    selectedLines.length > 0 ||
    Boolean(selectedStationCode) ||
    Boolean(selectedStopBoard);
  const isNearbyActive = activeTab === "explore" && isNearbyOpen;
  const isStopBoardActive = activeTab === "explore" && !isNearbyOpen && Boolean(selectedStopBoard);
  const isOpenExplore = activeTab === "explore" && !hasSelection && !isNearbyOpen;
  const isMobileDraggable = !isDesktop && activeTab === "explore" && hasSelection;

  const {
    sheetRef,
    sliderRef,
    currentSnap,
    snapHeight,
    isDragging,
    sheetStyle,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    handleKeyDown,
  } = useDraggableSheet({
    isDesktop,
    isMobileDraggable,
    selectionKey: `${focusedLine ?? ""}|${selectedStationCode ?? ""}|${selectedStopId ?? ""}|${selectedStopBoard?.stopId ?? ""}`,
    floatingCard,
  });

  const closePanel = useCallback(() => {
    setNearbyOpen(false);
    onChangeTab?.("explore");
  }, [onChangeTab, setNearbyOpen]);

  const openNearbyLine = useCallback(
    (line: string, stopId?: number) => { closePanel(); onOpenNearbyLine?.(line, stopId); },
    [closePanel, onOpenNearbyLine],
  );
  const openStopBoardLine = useCallback(
    (line: string, stopId?: number, tripId?: number) => {
      closePanel();
      if (onOpenNearbyLine) {
        onOpenNearbyLine(line, stopId, tripId);
      } else {
        onSelectResult(lineSelection(line));
      }
    },
    [closePanel, onOpenNearbyLine, onSelectResult],
  );
  const openSavedStopBoard = useCallback(
    (stop: FavoriteStop) => {
      setNearbyOpen(false);
      onOpenStopBoard?.(stop);
    },
    [onOpenStopBoard, setNearbyOpen],
  );
  const focusNearbyLocation = useCallback(
    (lat: number, lng: number) => {
      if (!isDesktop) {
        setNearbyOpen(false);
      }
      onFocusStopLocation?.(lat, lng);
    },
    [isDesktop, onFocusStopLocation, setNearbyOpen],
  );
  const openNearbyStation = useCallback(
    (code: string, name: string) => { closePanel(); onOpenNearbyStation?.(code, name); },
    [closePanel, onOpenNearbyStation],
  );
  const selectSavedResult = useCallback(
    (result: SearchSelection) => { closePanel(); onSelectResult(result); },
    [closePanel, onSelectResult],
  );
  const closeLine = useCallback(
    (line: string) => { setNearbyOpen(false); onRemoveLine(line); },
    [onRemoveLine, setNearbyOpen],
  );
  const closeStation = useCallback(
    () => { setNearbyOpen(false); onSelectStationCode(null); },
    [onSelectStationCode, setNearbyOpen],
  );
  const openNearbyFromSaved = useCallback(() => {
    onChangeTab?.("explore");
    setNearbyOpen(true);
  }, [onChangeTab, setNearbyOpen]);

  if (isOpenExplore) return null;

  const effectiveLine =
    focusedLine ?? (!selectedStationCode && selectedLines.length > 0 ? selectedLines[selectedLines.length - 1] : null);
  const currentDirectionId = effectiveLine ? (lineDirections[effectiveLine] ?? 0) : 0;
  const panelLabel =
    activeTab === "saved"
      ? "Salvos"
      : activeTab === "settings"
        ? "Configurações"
        : isNearbyActive
          ? "Perto de você"
          : isStopBoardActive && selectedStopBoard
            ? `Painel de ${selectedStopBoard.name}`
            : "Painel de navegação";
  const isFavoriteId = (id: string) => favorites.some((f) => f.id === id);

  return (
    <aside
      ref={sheetRef}
      data-map-inset="sheet"
      data-snap={isMobileDraggable ? currentSnap : undefined}
      role="region"
      aria-label={panelLabel}
      tabIndex={-1}
      style={sheetStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      className={cn(
        "glass-panel-dense fixed z-20 flex flex-col overflow-hidden transition-shadow duration-300",
        "left-2 right-2 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.75rem)] rounded-[1.75rem]",
        "md:left-[96px] md:top-[5.5rem] md:bottom-4 md:right-auto md:w-[360px] lg:w-[400px] md:rounded-[1.75rem]",
        isDragging && isMobileDraggable && "cursor-grabbing",
      )}
    >
      {isMobileDraggable && (
        <div
          data-drag-handle
          className={cn(
            "flex min-h-11 shrink-0 cursor-grab items-center justify-center px-4 py-2 touch-none select-none md:hidden",
            isDragging && "cursor-grabbing",
          )}
        >
          <div
            ref={sliderRef}
            role="slider"
            tabIndex={0}
            aria-label="Arraste para expandir ou recolher"
            aria-valuemin={SNAP_POINTS.peek}
            aria-valuemax={SNAP_POINTS.full}
            aria-valuenow={snapHeight}
            onKeyDown={handleKeyDown}
            className="flex min-h-7 w-full items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                "h-1.5 w-11 rounded-full bg-foreground/25 transition-all duration-200 dark:bg-white/30",
                isDragging && "w-14 bg-foreground/45 dark:bg-white/50",
              )}
              aria-hidden
            />
          </div>
        </div>
      )}

      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-4 scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent",
          isMobileDraggable && "pt-1 md:pt-4",
        )}
      >
        {activeTab === "saved" && (
          <SavedPanel
            favorites={favorites}
            onSelectResult={selectSavedResult}
            onToggleFavorite={onToggleFavorite}
            onOpenNearby={onOpenNearbyLine && onOpenNearbyStation ? openNearbyFromSaved : undefined}
            onOpenStopBoard={onOpenStopBoard ? openSavedStopBoard : undefined}
            onPlanToPlace={onPlanToPlace}
            onPickSavedPlace={onPickSavedPlace}
            onClose={closePanel}
          />
        )}

        {activeTab === "settings" && (
          <SettingsPanel
            metroStatus={metroStatus}
            socketState={socketState}
            disconnected={disconnected}
            busMode={busMode}
            onBusModeChange={onBusModeChange}
            uses3D={uses3D}
            slow3DActive={slow3DActive}
            onResetSlow3D={onResetSlow3D}
            onClose={closePanel}
          />
        )}

        {isNearbyActive && (
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold leading-tight text-foreground">Perto de você</h2>
              <button
                type="button"
                onClick={() => setNearbyOpen(false)}
                aria-label="Fechar paradas próximas"
                className="touch-target glass-pill glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            {onOpenNearbyLine && onOpenNearbyStation && (
              <div className="mt-3">
                <NearbyPanel
                  hideHeading
                  onOpenLine={openNearbyLine}
                  onOpenStation={openNearbyStation}
                  onOpenStopBoard={onOpenStopBoard ? openSavedStopBoard : undefined}
                  onFocusLocation={onFocusStopLocation ? focusNearbyLocation : undefined}
                  onPlanToPlace={onPlanToPlace}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === "explore" && !isNearbyOpen && hasSelection && (
          <>
            <ConnectionBanner />
            {selectedStopBoard ? (
              <StopBoardPanel
                stop={selectedStopBoard}
                onClose={() => onCloseStopBoard?.()}
                onSelectLine={openStopBoardLine}
                onFocusLocation={onFocusStopLocation}
                onPlanToPlace={onPlanToPlace}
                onShare={onShare}
                now={now}
              />
            ) : (
              <>
                <SelectionChipBar
                  selectedLines={selectedLines}
                  focusedLine={effectiveLine}
                  selectedStationCode={selectedStationCode}
                  selectedStation={selectedStation}
                  onSelectFocusedLine={onSelectFocusedLine}
                  onCloseLine={closeLine}
                  onCloseStation={closeStation}
                />
                {effectiveLine && (
                  <BusLineDetailView
                    focusedLine={effectiveLine}
                    currentDirectionId={currentDirectionId}
                    currentRouteData={activeBusRoutesData[effectiveLine]}
                    focusedBusVehicles={busVehicles}
                    busesOtherWay={busesOtherWay}
                    onShowVehicle={onShowVehicle}
                    busStatus={busStatus}
                    busDataQuality={busDataQuality}
                    busLastUpdate={busLastUpdate}
                    isBusLoading={isBusLoading}
                    busError={busError}
                    onRetryBus={onRetryBus}
                    selectedStopId={selectedStopId}
                    onSelectStop={onSelectStop}
                    onChangeLineDirection={onChangeLineDirection}
                    isRealtimeFallback={isRealtimeFallback}
                    hasCachedRoutes={hasCachedRoutes}
                    disconnected={disconnected}
                    isFavorite={isFavoriteId(`line-${effectiveLine}`)}
                    onToggleFavorite={onToggleFavorite}
                    onShare={onShare}
                    routeLine={routeLine}
                    onOpenStopBoard={onOpenStopBoard}
                    now={now}
                  />
                )}
                {effectiveLine === null && selectedStationCode && (
                  <MetroStationDetailView
                    selectedStationCode={selectedStationCode}
                    selectedStation={selectedStation}
                    isStationsLoading={isStationsLoading}
                    selectedPlatform={selectedPlatform}
                    onSelectPlatform={onSelectPlatform}
                    metroTrains={metroTrains}
                    metroStatus={metroStatus}
                    metroRealtimeMode={metroRealtimeMode}
                    isMetroLoading={isMetroLoading}
                    metroError={metroError}
                    disconnected={disconnected}
                    isFavorite={isFavoriteId(`station-${selectedStationCode}`)}
                    onToggleFavorite={onToggleFavorite}
                    onShare={onShare}
                    onCloseStation={closeStation}
                    onFocusLocation={onFocusStopLocation}
                    now={now}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
