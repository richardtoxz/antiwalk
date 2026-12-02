"use client";

import {
  useRef,
  useEffect,
  useCallback,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  Bus,
  Check,
  ChevronDown,
  ChevronUp,
  Radio,
  Route,
  Share2,
  Star,
  TrainFront,
  X,
} from "lucide-react";
import { lineSelection, stationSelection } from "@/lib/navigation/favorites";
import { recentsStore } from "@/lib/navigation/selection-store";
import { positionQuality } from "@/lib/transport/quality";
import { cn } from "@/lib/utils";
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
import ArrivalPanel from "./ArrivalPanel";
import ConnectionBanner, { useConnection } from "./ConnectionBanner";
import InstallApp from "./InstallApp";
import NearbyPanel from "./NearbyPanel";
import QuickGuide from "./QuickGuide";

// Black or white, whichever reads better on the operator color.
function readableOn(hex?: string | null): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!match) return "#000000";
  const value = parseInt(match[1], 16);
  const luminance = (0.299 * (value >> 16) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255)) / 255;
  return luminance > 0.6 ? "#000000" : "#FFFFFF";
}

const SNAP_POINTS = {
  closed: 0,
  peek: 16,
  half: 50,
  full: 82,
} as const;

type SnapPoint = keyof typeof SNAP_POINTS;

const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

function subscribeDesktop(notify: () => void) {
  const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mq.addEventListener("change", notify);
  return () => mq.removeEventListener("change", notify);
}

function readDesktop() {
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function readDesktopOnServer() {
  return false;
}

export interface BottomSheetProps {
  selectedStation?: MetroStation;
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
  busDataQuality: string;
  now: number;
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
  onSelectResult: (result: SearchSelection) => void;
  isRealtimeFallback?: boolean;
  hasCachedRoutes?: boolean;
  busMode?: "auto" | "light" | "full";
  onBusModeChange?: (mode: "auto" | "light" | "full") => void;
  uses3D?: boolean;
  favorites?: SearchSelection[];
  onToggleFavorite?: (item: SearchSelection) => void;
  onShare?: () => Promise<"shared" | "copied" | "failed">;
  onOpenNearbyLine?: (line: string, stopId?: number) => void;
  onOpenNearbyStation?: (code: string, name: string) => void;
  onPlanRoute?: () => void;
}

function getSnapPointFromHeight(heightPercent: number): SnapPoint {
  const points = Object.entries(SNAP_POINTS) as [SnapPoint, number][];
  let closest: SnapPoint = "peek";
  let minDiff = Infinity;

  for (const [name, value] of points) {
    const diff = Math.abs(heightPercent - value);
    if (diff < minDiff) {
      minDiff = diff;
      closest = name;
    }
  }
  return closest;
}

function getVelocitySnapPoint(currentHeight: number, velocity: number): SnapPoint {
  if (Math.abs(velocity) > 0.5) {
    if (velocity > 0) {
      if (currentHeight < SNAP_POINTS.peek) return "peek";
      if (currentHeight < SNAP_POINTS.half) return "half";
      return "full";
    }

    if (currentHeight > SNAP_POINTS.half) return "half";
    if (currentHeight > SNAP_POINTS.peek) return "peek";
    return "closed";
  }

  return getSnapPointFromHeight(currentHeight);
}

function getRealtimeModeLabel(mode: MetroRealtimeMode): string {
  if (mode === "ws") return "Previsões ao vivo conectadas";
  if (mode === "polling") return "Atualizando previsões";
  return "Aguardando previsões";
}

function formatTimeAgo(timestamp: string | null, now: number): string {
  if (!timestamp) return "Sem atualização ainda";

  const deltaMs = now - new Date(timestamp).getTime();
  if (!Number.isFinite(deltaMs) || deltaMs < 0) return "Atualizado agora";

  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 60) return `Atualizado há ${seconds} s`;

  const minutes = Math.floor(seconds / 60);
  return `Atualizado há ${minutes} min`;
}

function formatMetroOperation(status?: MetroScheduleEntry): string {
  if (!status) return "Horário indisponível";
  if (status.st_paralisado === "s") return "Operação paralisada";
  return `${status.ds_hora_inicio.slice(0, 5)} – ${status.ds_hora_fim.slice(0, 5)}`;
}

function BusLoadingSkeleton() {
  return (
    <div className="mt-4 space-y-3" role="status">
      <div className="glass-card rounded-[1.25rem] p-3">
        <div className="skeleton-shimmer h-3 w-24 rounded-md" aria-hidden />
        <div className="skeleton-shimmer mt-2 h-4 w-48 rounded-md" aria-hidden />
      </div>
      <div className="space-y-2 pt-1">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex min-h-12 items-center gap-3 px-1">
            <div className="skeleton-shimmer h-3 w-3 shrink-0 rounded-full" aria-hidden />
            <div className="skeleton-shimmer h-4 flex-1 rounded-md" aria-hidden />
          </div>
        ))}
      </div>
      <span className="sr-only">Carregando paradas e posições…</span>
    </div>
  );
}

function MetroLoadingSkeleton() {
  return (
    <div className="mt-4 space-y-2.5" role="status">
      {[0, 1, 2].map((i) => (
        <div key={i} className="glass-card flex min-h-14 items-center justify-between gap-3 rounded-[1.25rem] p-3.5">
          <div className="flex-1 space-y-1.5">
            <div className="skeleton-shimmer h-4 w-40 rounded-md" aria-hidden />
            <div className="skeleton-shimmer h-3 w-28 rounded-md" aria-hidden />
          </div>
          <div className="skeleton-shimmer h-7 w-16 shrink-0 rounded-full" aria-hidden />
        </div>
      ))}
      <span className="sr-only">Carregando chegadas…</span>
    </div>
  );
}

export default function BottomSheet({
  selectedStation,
  selectedPlatform,
  onSelectPlatform,
  metroTrains,
  metroStatus,
  metroRealtimeMode,
  isMetroLoading,
  metroError,
  isBusLoading,
  busError,
  onRetryBus,
  busLastUpdate,
  busDataQuality,
  now,
  selectedStopId,
  onSelectStop,
  socketState,
  selectedLines,
  focusedLine,
  onSelectFocusedLine,
  onRemoveLine,
  selectedStationCode,
  onSelectStationCode,
  lineDirections,
  onChangeLineDirection,
  activeBusRoutesData,
  busVehicles,
  onSelectResult,
  isRealtimeFallback = false,
  hasCachedRoutes = false,
  busMode = "auto",
  onBusModeChange,
  uses3D = false,
  favorites = [],
  onToggleFavorite,
  onShare,
  onOpenNearbyLine,
  onOpenNearbyStation,
  onPlanRoute,
}: BottomSheetProps) {
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const disconnected = useConnection().status !== "online";
  const [expandedStops, setExpandedStops] = useState<string | null>(null);
  const stopListKey = `${focusedLine}:${focusedLine ? lineDirections[focusedLine] ?? 0 : 0}`;
  const showAllStops = expandedStops === stopListKey;
  const setShowAllStops = (open: boolean) => setExpandedStops(open ? stopListKey : null);

  const showActionStatus = useCallback((message: string) => {
    setActionStatus(message);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      statusTimerRef.current = null;
      setActionStatus(null);
    }, 2500);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const share = async () => {
    if (!onShare) return;
    const result = await onShare();
    if (result === "copied") {
      showActionStatus("Link copiado!");
    } else if (result === "failed") {
      showActionStatus("Não foi possível copiar o link");
    }
  };

  const isFavorite = (id: string) => favorites.some((f) => f.id === id);

  const handleToggleFavorite = (item: SearchSelection) => {
    if (!onToggleFavorite) return;
    const removing = isFavorite(item.id);
    onToggleFavorite(item);
    showActionStatus(removing ? "Removido dos favoritos" : "Salvo nos favoritos");
  };

  const viewActions = (item: SearchSelection) => (
    <div className="flex shrink-0 items-center gap-1.5">
      {onToggleFavorite && (
        <button
          type="button"
          onClick={() => handleToggleFavorite(item)}
          aria-pressed={isFavorite(item.id)}
          aria-label={isFavorite(item.id) ? "Remover dos favoritos" : "Salvar nos favoritos"}
          className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Star
            className={cn("h-5 w-5", isFavorite(item.id) && "fill-current text-amber-700 dark:text-cta")}
            aria-hidden
          />
        </button>
      )}
      {onShare && (
        <button
          type="button"
          onClick={share}
          aria-label="Compartilhar"
          className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Share2 className="h-5 w-5" aria-hidden />
        </button>
      )}
    </div>
  );

  const sheetRef = useRef<HTMLDivElement>(null);
  const [currentSnap, setCurrentSnap] = useState<SnapPoint>("peek");
  const currentSnapRef = useRef<SnapPoint>("peek");
  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const [heightPercent, setHeightPercent] = useState<number>(SNAP_POINTS.peek);
  const heightPercentRef = useRef<number>(SNAP_POINTS.peek);

  const dragState = useRef({
    startY: 0,
    startHeight: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });

  const rafRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const isDesktop = useSyncExternalStore(subscribeDesktop, readDesktop, readDesktopOnServer);

  const currentDirectionId = focusedLine ? (lineDirections[focusedLine] ?? 0) : 0;
  const currentRouteData = focusedLine ? activeBusRoutesData[focusedLine] : undefined;
  const currentDirection = currentRouteData?.directions.find(
    (d) => d.directionId === currentDirectionId
  );
  const routeStops = currentDirection?.tripDetails.stops ?? [];

  const dataLabels: Record<string, string> = {
    fresh: "Posições ao vivo",
    mixed: "Parte das posições está desatualizada",
    stale: "Posições sem atualização recente",
    expired: "Posições expiradas — aguardando sinal",
    unknown: "Horário das posições não confirmado",
    waiting: "Aguardando sinal ao vivo",
    unavailable: "Dados ao vivo indisponíveis agora",
    empty: "Nenhum ônibus no mapa para este sentido agora",
  };

  const clearAnimations = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearAnimations();
  }, [clearAnimations]);

  const animateToSnap = useCallback(
    (snap: SnapPoint) => {
      const targetHeight = SNAP_POINTS[snap];
      setCurrentSnap(snap);
      currentSnapRef.current = snap;
      clearAnimations();

      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        heightPercentRef.current = targetHeight;
        setHeightPercent(targetHeight);
        return;
      }

      const animate = () => {
        const current = heightPercentRef.current;
        const diff = targetHeight - current;
        if (Math.abs(diff) < 0.5) {
          heightPercentRef.current = targetHeight;
          setHeightPercent(targetHeight);
          rafRef.current = null;
          return;
        }
        const next = current + diff * 0.22;
        heightPercentRef.current = next;
        setHeightPercent(next);
        rafRef.current = requestAnimationFrame(animate);
      };

      rafRef.current = requestAnimationFrame(animate);
      snapTimerRef.current = window.setTimeout(() => {
        clearAnimations();
        heightPercentRef.current = targetHeight;
        setHeightPercent(targetHeight);
      }, 260);
    },
    [clearAnimations]
  );

  const handleDragStart = useCallback(
    (clientY: number) => {
      clearAnimations();
      isDraggingRef.current = true;
      setIsDragging(true);
      dragState.current = {
        startY: clientY,
        startHeight: heightPercentRef.current,
        lastY: clientY,
        lastTime: Date.now(),
        velocity: 0,
      };
    },
    [clearAnimations]
  );

  const handleDragMove = useCallback((clientY: number) => {
    if (!isDraggingRef.current) return;

    const { startY, startHeight, lastY, lastTime } = dragState.current;
    const viewportHeight = Math.max(window.innerHeight, 1);
    const deltaY = startY - clientY;
    const deltaPercent = (deltaY / viewportHeight) * 100;

    const sampleTime = Date.now();
    const timeDelta = sampleTime - lastTime;
    if (timeDelta > 0) {
      dragState.current.velocity = (lastY - clientY) / timeDelta;
    }

    dragState.current.lastY = clientY;
    dragState.current.lastTime = sampleTime;

    const rawHeight = startHeight + deltaPercent;
    let newHeight = Math.max(SNAP_POINTS.closed, Math.min(SNAP_POINTS.full, rawHeight));

    if (rawHeight < SNAP_POINTS.closed) {
      newHeight = Math.max(0, SNAP_POINTS.closed - (SNAP_POINTS.closed - rawHeight) * 0.2);
    } else if (rawHeight > SNAP_POINTS.full) {
      newHeight = Math.min(SNAP_POINTS.full + 4, SNAP_POINTS.full + (rawHeight - SNAP_POINTS.full) * 0.2);
    }

    heightPercentRef.current = newHeight;
    setHeightPercent(newHeight);
  }, []);

  const finishDrag = useCallback(
    (applyVelocity: boolean) => {
      const pointerId = activePointerIdRef.current;
      activePointerIdRef.current = null;

      if (pointerId !== null && sheetRef.current) {
        try {
          if (sheetRef.current.hasPointerCapture(pointerId)) {
            sheetRef.current.releasePointerCapture(pointerId);
          }
        } catch {
          // Capture may already be released when browser cancels the gesture.
        }
      }

      if (!isDraggingRef.current) return;

      isDraggingRef.current = false;
      setIsDragging(false);

      const snap = applyVelocity
        ? getVelocitySnapPoint(heightPercentRef.current, dragState.current.velocity)
        : getSnapPointFromHeight(heightPercentRef.current);
      animateToSnap(snap);
    },
    [animateToSnap]
  );

  useEffect(() => {
    const handleWindowBlur = () => {
      finishDrag(false);
    };
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, [finishDrag]);

  const handlePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (isDesktop) return;
      if ((e.target as HTMLElement).closest("button")) return;
      if (!(e.target as HTMLElement).closest("[data-drag-handle]")) return;
      if (activePointerIdRef.current !== null) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      e.preventDefault();
      activePointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events in tests may not support pointer capture.
      }
      handleDragStart(e.clientY);
    },
    [handleDragStart, isDesktop]
  );

  const handlePointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current || activePointerIdRef.current !== e.pointerId) return;
      e.preventDefault();
      handleDragMove(e.clientY);
    },
    [handleDragMove]
  );

  const handlePointerUp = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(true);
    },
    [finishDrag]
  );

  const handlePointerCancel = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(false);
    },
    [finishDrag]
  );

  const handleLostPointerCapture = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(false);
    },
    [finishDrag]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (isDesktop) return;

      const snapOrder: SnapPoint[] = ["closed", "peek", "half", "full"];
      const currentIndex = snapOrder.indexOf(currentSnap);

      switch (e.key) {
        case "ArrowUp":
        case "ArrowLeft":
          e.preventDefault();
          if (currentIndex < snapOrder.length - 1) {
            animateToSnap(snapOrder[currentIndex + 1]);
          }
          break;
        case "ArrowDown":
        case "ArrowRight":
          e.preventDefault();
          if (currentIndex > 0) {
            animateToSnap(snapOrder[currentIndex - 1]);
          }
          break;
        case "Home":
          e.preventDefault();
          animateToSnap("full");
          break;
        case "End":
        case "Escape":
          e.preventDefault();
          animateToSnap("peek");
          break;
      }
    },
    [currentSnap, animateToSnap, isDesktop]
  );

  // Choosing something to look at raises a collapsed sheet on phones, so its details show right away.
  const selectionKey = `${focusedLine ?? ""}|${selectedStationCode ?? ""}|${selectedStopId ?? ""}`;
  const lastSelection = useRef(selectionKey);
  useEffect(() => {
    if (selectionKey === lastSelection.current) return;
    lastSelection.current = selectionKey;
    if (selectionKey === "||" || isDesktop) return;
    const frame = requestAnimationFrame(() => {
      if (currentSnapRef.current === "peek" || currentSnapRef.current === "closed") {
        animateToSnap("half");
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [selectionKey, isDesktop, animateToSnap]);

  // A stop chosen on the map scrolls into view in the list.
  useEffect(() => {
    if (selectedStopId == null) return;
    const frame = requestAnimationFrame(() => {
      document.querySelector(`[data-stop-id="${selectedStopId}"]`)?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedStopId]);

  useEffect(() => {
    if (currentSnap === "full" && !isDesktop) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }

    return () => {
      document.body.style.overflow = "";
    };
  }, [currentSnap, isDesktop]);

  const sheetHeight = isDesktop ? undefined : `${heightPercent}dvh`;
  const lineColor = currentRouteData?.route.color ?? "var(--muted)";
  const freshCount = busVehicles.filter((v) => positionQuality(v, now) === "fresh").length;
  const recents = useSyncExternalStore(recentsStore.subscribe, recentsStore.read, recentsStore.readOnServer).slice(0, 5);
  const isCollapsed = currentSnap === "peek" || currentSnap === "closed";
  const hasHiddenStops =
    !showAllStops &&
    routeStops.some((stop, index) => index > 0 && index < routeStops.length - 1 && stop.stopId !== selectedStopId);

  return (
    <div
      ref={sheetRef}
      className={cn(
        "glass-panel fixed z-10 flex flex-col overflow-hidden transition-shadow duration-300",
        "left-0 right-0 bottom-0 rounded-t-[1.75rem]",
        "md:left-4 md:top-[5.75rem] md:bottom-4 md:right-auto md:w-[392px] lg:w-[412px] md:rounded-[1.75rem]",
        isDragging && !isDesktop && "cursor-grabbing"
      )}
      style={{
        height: sheetHeight,
        minHeight: isDesktop ? undefined : "104px",
        maxHeight: isDesktop ? undefined : "82dvh",
        transition: isDragging && !isDesktop ? "none" : "height 0.28s cubic-bezier(0.32, 0.72, 0, 1)",
        willChange: "height",
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      role="dialog"
      aria-label="Painel de navegação"
      aria-modal={currentSnap === "full" && !isDesktop}
      tabIndex={-1}
    >
      <div
        data-drag-handle
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 px-4 py-2 cursor-grab touch-none select-none md:hidden",
          isDragging && "cursor-grabbing"
        )}
      >
        <div
          role="slider"
          tabIndex={0}
          aria-label="Arraste para expandir ou recolher"
          aria-valuemin={0}
          aria-valuemax={SNAP_POINTS.full}
          aria-valuenow={Math.round(heightPercent)}
          onKeyDown={handleKeyDown}
          className="flex min-h-11 flex-1 items-center justify-start rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            className={cn(
              "mx-auto h-1.5 w-11 rounded-full bg-muted-foreground/35 transition-all duration-200",
              isDragging && "w-14 bg-muted-foreground/55"
            )}
            aria-hidden
          />
        </div>
        <button
          type="button"
          onClick={() => animateToSnap(isCollapsed ? "half" : "peek")}
          aria-expanded={!isCollapsed}
          aria-label={isCollapsed ? "Ver mais informações" : "Recolher painel para ver o mapa"}
          className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>{isCollapsed ? "Ver mais" : "Ver mapa"}</span>
          {isCollapsed ? (
            <ChevronUp className="h-4 w-4" aria-hidden />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden />
          )}
        </button>
      </div>

      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-safe-bottom md:p-4",
          "scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent"
        )}
      >
        {(selectedLines.length > 0 || selectedStationCode) && <ConnectionBanner />}

        {(selectedLines.length > 0 || selectedStationCode) && (
          <div className="mb-4 flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none select-none">
            {selectedStationCode && (
              <span
                className={cn(
                  "flex shrink-0 items-center rounded-full border text-sm font-medium",
                  focusedLine === null
                    ? "border-foreground bg-foreground text-background"
                    : "glass-pill text-foreground"
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectFocusedLine(null)}
                  className="flex min-h-11 items-center gap-1.5 pl-3.5 pr-1.5"
                >
                  <TrainFront className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="max-w-[10rem] truncate">{selectedStation?.nome ?? selectedStationCode}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectStationCode(null)}
                  aria-label="Fechar estação"
                  className="flex min-h-11 items-center pl-1.5 pr-3"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </span>
            )}
            {selectedLines.map((line) => (
              <span
                key={line}
                className={cn(
                  "flex shrink-0 items-center rounded-full border text-sm font-semibold",
                  focusedLine === line
                    ? "border-foreground bg-foreground text-background"
                    : "glass-pill text-foreground"
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectFocusedLine(line)}
                  className="flex min-h-11 items-center gap-1.5 pl-3.5 pr-1.5 tabular-nums"
                >
                  <Bus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>{line}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveLine(line)}
                  aria-label={`Fechar linha ${line}`}
                  className="flex min-h-11 items-center pl-1.5 pr-3"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </span>
            ))}
          </div>
        )}

        {selectedLines.length === 0 && !selectedStationCode && (
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold leading-tight text-foreground min-[360px]:text-lg">
                  Para onde você vai?
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Busque uma linha, estação ou endereço acima.
                </p>
              </div>
              {onPlanRoute && (
                <button
                  type="button"
                  onClick={onPlanRoute}
                  className="glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[360px]:px-3.5 min-[360px]:text-sm"
                >
                  <Route className="h-4 w-4 shrink-0" aria-hidden />
                  <span>Traçar rota</span>
                </button>
              )}
            </div>

            <div className="mt-4 empty:hidden">
              <ConnectionBanner />
            </div>

            <QuickGuide />

            {onOpenNearbyLine && onOpenNearbyStation && (
              <NearbyPanel onOpenLine={onOpenNearbyLine} onOpenStation={onOpenNearbyStation} />
            )}

            {favorites.length > 0 && (
              <section className="mt-5" aria-label="Favoritos">
                <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Favoritos</h3>
                <ul className="glass-card divide-y divide-border/50 overflow-hidden rounded-[1.25rem]">
                  {favorites.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelectResult(item)}
                        className="glass-interactive flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <Star className="h-4 w-4 shrink-0 fill-current text-amber-700 dark:text-cta" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-foreground">{item.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {recents.length > 0 && (
              <section className="mt-5" aria-label="Buscas recentes">
                <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Recentes</h3>
                <ul className="glass-card divide-y divide-border/50 overflow-hidden rounded-[1.25rem]">
                  {recents.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelectResult(item)}
                        className="glass-interactive flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        {item.type === "line" ? (
                          <Bus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                        ) : (
                          <TrainFront className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-foreground">{item.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <InstallApp />

            <div className="glass-card mt-5 flex flex-wrap items-center justify-between gap-2.5 rounded-[1.25rem] p-3.5 text-sm">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-muted/80 text-foreground">
                  <TrainFront className="h-4 w-4" aria-hidden />
                </span>
                <span className="font-semibold text-foreground">Metrô DF</span>
              </div>
              <span
                className={cn(
                  "glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium",
                  metroStatus?.st_paralisado === "s" ? "text-destructive" : "text-foreground"
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    metroStatus?.st_paralisado === "s"
                      ? "bg-destructive"
                      : metroStatus
                        ? "bg-emerald-600 dark:bg-emerald-400"
                        : "bg-muted-foreground/50"
                  )}
                  aria-hidden
                />
                <span>{formatMetroOperation(metroStatus)}</span>
              </span>
            </div>

            {!disconnected && (
              <p role="status" className="mt-3 flex items-center gap-2 px-1 text-xs text-muted-foreground">
                <span
                  className={cn("h-2 w-2 rounded-full", socketState === "open" ? "bg-cta" : "bg-muted-foreground/50")}
                  aria-hidden
                />
                <span>{socketState === "open" ? "Dados ao vivo conectados" : "Reconectando aos dados ao vivo…"}</span>
              </p>
            )}

            {onBusModeChange && (
              <details className="glass-card group mt-4 rounded-[1.25rem]">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-3.5 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">
                  <span>Mapa e desempenho</span>
                  <ChevronDown
                    className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
                    aria-hidden
                  />
                </summary>
                <fieldset className="px-3.5 pb-3.5 pt-1">
                  <legend className="sr-only">Mapa e desempenho</legend>
                  <div className="space-y-2">
                    {([
                      ["auto", "Automático (recomendado)"],
                      ["light", "Econômico (menos bateria)"],
                      ["full", "Mapa 3D"],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={busMode === value}
                        onClick={() => onBusModeChange(value)}
                        className={cn(
                          "glass-interactive flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 text-left text-sm font-medium",
                          busMode === value
                            ? "border-foreground bg-foreground text-background"
                            : "border-border/70 text-foreground hover:bg-accent/60"
                        )}
                      >
                        <span>{label}</span>
                        {busMode === value && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2.5 text-xs text-muted-foreground" suppressHydrationWarning>
                    {uses3D
                      ? "Usando modelos 3D. Aproxime o mapa para ver os ônibus e as paradas em detalhes."
                      : busMode === "light"
                        ? "Usando ícones leves, que economizam bateria e dados móveis."
                        : busMode === "full"
                          ? "Este aparelho não oferece 3D. Usando ícones leves."
                          : "Usando ícones leves adaptados para este aparelho."}
                  </p>
                </fieldset>
              </details>
            )}
          </div>
        )}

        {focusedLine && (
          <div>
            <div className="flex items-start gap-3">
              <span
                className="shrink-0 rounded-xl px-3 py-1.5 text-base font-bold tabular-nums shadow-sm"
                style={{ backgroundColor: lineColor, color: readableOn(currentRouteData?.route.color) }}
              >
                {focusedLine}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="line-clamp-2 text-base font-semibold leading-snug text-foreground" title={currentRouteData?.route.longName}>
                  {currentRouteData?.route.longName ??
                    (busError || disconnected ? "Itinerário indisponível no momento" : "Carregando itinerário…")}
                </h2>
                {currentRouteData?.route.price ? (
                  <p className="mt-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                    Tarifa R$ {currentRouteData.route.price.toFixed(2).replace(".", ",")}
                  </p>
                ) : null}
              </div>
              {viewActions(lineSelection(focusedLine, currentRouteData?.route.longName))}
            </div>

            {actionStatus && (
              <p
                role="status"
                aria-live="polite"
                className="glass-pill mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
              >
                <Check className="h-3.5 w-3.5 text-amber-800 dark:text-cta" aria-hidden />
                <span>{actionStatus}</span>
              </p>
            )}

            {currentRouteData && currentRouteData.directions.length > 1 && (() => {
              const current =
                currentRouteData.directions.find((d) => d.directionId === currentDirectionId) ??
                currentRouteData.directions[0];
              const other =
                currentRouteData.directions.find((d) => d.directionId !== current.directionId) ?? current;
              return (
                <div className="glass-card mt-3 flex items-center justify-between gap-3 rounded-[1.25rem] p-3">
                  <div className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-muted-foreground">Sentido atual</span>
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {current.tripDetails.tripName || (current.directionId === 0 ? "Ida" : "Volta")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeLineDirection(focusedLine, other.directionId)}
                    className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden />
                    <span>Trocar sentido</span>
                  </button>
                </div>
              );
            })()}

            <div className="mt-3 flex flex-wrap items-center gap-2" role="status">
              {freshCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-cta px-3 py-1 text-xs font-bold text-cta-foreground tabular-nums">
                  <span className="h-2 w-2 rounded-full bg-cta-foreground" aria-hidden />
                  <span>{freshCount === 1 ? "1 ônibus no mapa agora" : `${freshCount} ônibus no mapa agora`}</span>
                </span>
              ) : (
                <span className="glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-foreground">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden />
                  <span>{disconnected ? "Sem sinal ao vivo no momento" : dataLabels[busDataQuality] ?? "Aguardando sinal"}</span>
                </span>
              )}
              {(!disconnected || busLastUpdate) && (
                <span className="text-xs text-muted-foreground tabular-nums">{formatTimeAgo(busLastUpdate, now)}</span>
              )}
            </div>

            {isRealtimeFallback && (
              <p className="mt-1.5 text-xs text-amber-800 dark:text-amber-400">
                Conexão ao vivo interrompida. Consultando as posições a cada 15 segundos.
              </p>
            )}
            {hasCachedRoutes && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                Itinerário salvo no aparelho. A atualização ainda não foi confirmada.
              </p>
            )}
            {freshCount > 0 && ["mixed", "stale", "expired", "unknown", "unavailable"].includes(busDataQuality) && (
              <p className="mt-1.5 text-xs text-amber-800 dark:text-amber-400">
                {dataLabels[busDataQuality]}. Posições antigas não confirmam a chegada do ônibus.
              </p>
            )}

            {isBusLoading && <BusLoadingSkeleton />}

            {busError && !disconnected && (
              <div role="alert" className="mt-4 rounded-[1.25rem] border border-destructive/40 bg-destructive/5 p-3.5 text-sm text-destructive">
                <p className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>{busError}</span>
                </p>
                <button
                  type="button"
                  onClick={onRetryBus}
                  className="glass-interactive mt-2.5 min-h-11 rounded-xl border border-current px-3.5 text-xs font-semibold"
                >
                  Tentar novamente
                </button>
              </div>
            )}

            {!isBusLoading && !busError && routeStops.length > 0 && (
              <section className="mt-5" aria-label="Paradas">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-xs font-semibold text-muted-foreground">Paradas</h3>
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">{routeStops.length}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">Toque em uma parada para ver horários</p>

                <ol className="relative mt-2">
                  <span
                    className="absolute bottom-6 left-[5px] top-6 w-0.5 rounded-full opacity-40"
                    style={{ backgroundColor: lineColor }}
                    aria-hidden
                  />
                  {routeStops.map((stop, index) => {
                    const isEdge = index === 0 || index === routeStops.length - 1;
                    const isSelected = stop.stopId === selectedStopId;

                    // Collapsed: the first and last stops, the chosen one, and one "N stops" row per gap.
                    if (!showAllStops && !isEdge && !isSelected) {
                      const previousShown = index - 1 === 0 || routeStops[index - 1]?.stopId === selectedStopId;
                      if (!previousShown) return null;
                      let hidden = 0;
                      for (let i = index; i < routeStops.length - 1 && routeStops[i].stopId !== selectedStopId; i++) {
                        hidden++;
                      }
                      return (
                        <li key={`gap:${index}`} className="relative pl-6">
                          <span
                            className="absolute left-[2px] top-[20px] h-2 w-2 rounded-full"
                            style={{ backgroundColor: lineColor }}
                            aria-hidden
                          />
                          <button
                            type="button"
                            onClick={() => setShowAllStops(true)}
                            className="flex min-h-12 w-full items-center gap-2 border-b border-border/60 text-left text-sm text-muted-foreground hover:text-foreground"
                          >
                            <span className="flex-1 tabular-nums">
                              {hidden === 1 ? "Mais 1 parada intermediária" : `Mais ${hidden} paradas intermediárias`}
                            </span>
                            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
                          </button>
                        </li>
                      );
                    }

                    return (
                      <li key={`${stop.stopId}:${index}`} className="relative pl-6" data-stop-id={stop.stopId}>
                        <span
                          className="absolute left-0 top-[18px] h-3 w-3 rounded-full border-2 bg-card"
                          style={{
                            borderColor: lineColor,
                            backgroundColor: isEdge || isSelected ? lineColor : undefined,
                          }}
                          aria-hidden
                        />
                        <button
                          type="button"
                          onClick={() => onSelectStop(isSelected ? null : stop.stopId)}
                          aria-expanded={isSelected}
                          className={cn(
                            "flex min-h-12 w-full items-center gap-2 text-left",
                            !isSelected && "border-b border-border/60"
                          )}
                        >
                          <span className={cn("min-w-0 flex-1 truncate text-sm", (isEdge || isSelected) && "font-semibold")}>
                            {stop.name}
                          </span>
                          <ChevronDown
                            className={cn(
                              "h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                              isSelected && "rotate-180"
                            )}
                            aria-hidden
                          />
                        </button>
                        {isSelected && currentRouteData && (
                          <ArrivalPanel routeId={currentRouteData.route.routeId} stop={stop} />
                        )}
                      </li>
                    );
                  })}
                </ol>

                {hasHiddenStops && (
                  <button
                    type="button"
                    onClick={() => setShowAllStops(true)}
                    className="glass-pill glass-interactive mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="tabular-nums">Ver todas as {routeStops.length} paradas</span>
                  </button>
                )}

                {showAllStops && routeStops.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllStops(false)}
                    className="glass-pill glass-interactive mt-3 flex min-h-11 w-full items-center justify-center px-4 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Mostrar menos paradas
                  </button>
                )}
              </section>
            )}
          </div>
        )}

        {focusedLine === null && selectedStationCode && (
          <div>
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
                <TrainFront className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold leading-snug text-foreground">
                  {selectedStation?.nome ?? selectedStationCode}
                </h2>
                <p className="text-xs text-muted-foreground">Linha {selectedStation?.linha ?? "indisponível"}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{formatMetroOperation(metroStatus)}</p>
              </div>
              {selectedStationCode &&
                viewActions(stationSelection(selectedStationCode, selectedStation?.nome, selectedStation?.linha))}
            </div>

            {actionStatus && (
              <p
                role="status"
                aria-live="polite"
                className="glass-pill mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
              >
                <Check className="h-3.5 w-3.5 text-amber-800 dark:text-cta" aria-hidden />
                <span>{actionStatus}</span>
              </p>
            )}

            {selectedStation && (
              <div className="glass-card mt-3.5 rounded-[1.25rem] p-3" role="group" aria-label="Escolha o sentido da plataforma">
                <p className="mb-2 text-xs font-semibold text-muted-foreground">Escolha o sentido da plataforma</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {Object.entries(selectedStation.plataformas).map(([platform, sentido]) => (
                    <button
                      key={platform}
                      type="button"
                      onClick={() => onSelectPlatform(platform)}
                      aria-pressed={selectedPlatform === platform}
                      className={cn(
                        "glass-interactive min-h-12 rounded-xl border px-3 py-2 text-left",
                        selectedPlatform === platform
                          ? "border-foreground bg-foreground text-background"
                          : "border-border/70 text-foreground hover:bg-accent/60"
                      )}
                    >
                      <span className="block text-xs opacity-75">Plataforma {platform}</span>
                      <span className="block truncate text-sm font-semibold">{sentido}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p role="status" className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{disconnected ? "Previsões ao vivo indisponíveis" : getRealtimeModeLabel(metroRealtimeMode)}</span>
            </p>

            {isMetroLoading && <MetroLoadingSkeleton />}

            {metroError && !disconnected && (
              <p
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-[1.25rem] border border-destructive/40 bg-destructive/5 p-3.5 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{metroError}</span>
              </p>
            )}

            {!isMetroLoading && !metroError && metroTrains && (
              <section className="mt-5" aria-label="Próximos trens">
                <div className="mb-2 flex items-baseline justify-between">
                  <h3 className="text-xs font-semibold text-muted-foreground">Próximos trens</h3>
                  <span className="text-xs font-medium text-muted-foreground">{metroTrains.status_operacional}</span>
                </div>
                {metroTrains.trens.length === 0 ? (
                  <p className="glass-card rounded-[1.25rem] p-3.5 text-sm text-muted-foreground">
                    Sem trens previstos no momento para esta plataforma.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {metroTrains.trens
                      .slice()
                      .sort((a, b) => a.chegada_em_minutos - b.chegada_em_minutos)
                      .map((train) => {
                        const arrivingNow = train.chegada_em_minutos === 0;
                        return (
                          <li
                            key={`${train.id_trem}-${train.chegada_em_minutos}`}
                            className="glass-card flex min-h-14 items-center justify-between gap-3 rounded-[1.25rem] px-3.5 py-2.5"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-foreground">
                                {train.destino_final}
                              </span>
                              <span className="block truncate text-xs text-muted-foreground">{train.sentido}</span>
                            </span>
                            <span
                              className={cn(
                                "shrink-0 rounded-full px-3 py-1 text-xs font-bold tabular-nums",
                                arrivingNow
                                  ? "bg-cta text-cta-foreground"
                                  : "glass-pill text-amber-800 dark:text-cta"
                              )}
                            >
                              {arrivingNow ? "Na estação" : `${train.chegada_em_minutos} min`}
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
