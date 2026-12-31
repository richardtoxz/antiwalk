"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Bike,
  Building2,
  CreditCard,
  Layers,
  Loader2,
  Map as MapIcon,
  ParkingSquare,
  Route,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  BikeStationFilter,
  MobilityLayerKey,
  MobilityLayersState,
  MobilityLayerStatus,
} from "./useMobilityMapLayers";

interface LayerItemConfig {
  key: MobilityLayerKey;
  label: string;
  subtitle: string;
  swatchClass: string;
  Icon: LucideIcon;
  unit: string;
}

const LAYER_ITEMS: readonly LayerItemConfig[] = [
  {
    key: "bikeStations",
    label: "Bike Brasília",
    subtitle: "Estações e vagas ao vivo",
    swatchClass: "bg-emerald-600 dark:bg-emerald-400",
    Icon: Bike,
    unit: "estações",
  },
  {
    key: "bikeLanes",
    label: "Ciclovias (IDE-DF)",
    subtitle: "Malha cicloviária do DF",
    swatchClass: "bg-emerald-500 dark:bg-emerald-300",
    Icon: Route,
    unit: "trechos",
  },
  {
    key: "bikeRacks",
    label: "Bicicletários (DFTrans)",
    subtitle: "Paraciclos públicos",
    swatchClass: "bg-teal-600 dark:bg-teal-400",
    Icon: ParkingSquare,
    unit: "locais",
  },
  {
    key: "sbaPoints",
    label: "Cartão Mobilidade (SBA)",
    subtitle: "Emissão e recarga",
    swatchClass: "bg-blue-600 dark:bg-blue-400",
    Icon: CreditCard,
    unit: "postos",
  },
  {
    key: "terminals",
    label: "Terminais & BRT",
    subtitle: "Terminais rodoviários e BRT",
    swatchClass: "bg-indigo-600 dark:bg-indigo-400",
    Icon: Building2,
    unit: "terminais",
  },
  {
    key: "integrationAreas",
    label: "Áreas de integração",
    subtitle: "Zonas integradas do DF",
    swatchClass: "bg-sky-500 dark:bg-sky-300",
    Icon: MapIcon,
    unit: "áreas",
  },
];

const BIKE_FILTER_OPTIONS: readonly {
  id: BikeStationFilter;
  label: string;
  electric?: boolean;
}[] = [
  { id: "all", label: "Todas" },
  { id: "available", label: "Com bikes" },
  { id: "electric", label: "Elétricas", electric: true },
  { id: "docks", label: "Com vagas" },
];

export interface MapLayersMenuProps {
  layers: MobilityLayersState;
  bikeFilter: BikeStationFilter;
  layerStatus: Record<MobilityLayerKey, MobilityLayerStatus>;
  onToggleLayer: (key: MobilityLayerKey) => void;
  onChangeBikeFilter: (filter: BikeStationFilter) => void;
  onClearAll: () => void;
  isOpenExplore: boolean;
  hidden?: boolean;
}

export default function MapLayersMenu({
  layers,
  bikeFilter,
  layerStatus,
  onToggleLayer,
  onChangeBikeFilter,
  onClearAll,
  isOpenExplore,
  hidden = false,
}: MapLayersMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const headingId = useId();

  const activeCount = Object.values(layers).filter(Boolean).length;

  useEffect(() => {
    if (!open || hidden) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open, hidden]);

  if (hidden) return null;

  const isDialogOpen = open && !hidden;

  return (
    <div ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={
          activeCount > 0
            ? `Camadas do mapa (${activeCount} ${activeCount === 1 ? "ativa" : "ativas"})`
            : "Camadas do mapa"
        }
        title="Camadas do mapa"
        aria-expanded={isDialogOpen}
        aria-haspopup="dialog"
        aria-controls={isDialogOpen ? popoverId : undefined}
        className={cn(
          "glass-pill glass-interactive fixed bottom-[calc(314px+env(safe-area-inset-bottom,0px))] right-[calc(max(12px,env(safe-area-inset-right,0px))+10px)] z-20 min-h-11 min-w-11 h-[46px] w-[46px] items-center justify-center rounded-full shadow-[var(--glass-specular),inset_0_0_0_1px_var(--glass-border),var(--glass-shadow)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-[calc(242px+env(safe-area-inset-bottom,0px))] max-md:[@media(max-height:30rem)]:bottom-[calc(158px+env(safe-area-inset-bottom,0px))] max-md:[@media(max-height:30rem)]:right-[calc(max(12px,env(safe-area-inset-right,0px))+66px)]",
          isOpenExplore ? "flex" : "hidden md:flex",
          isDialogOpen || activeCount > 0
            ? "bg-white/80 text-foreground ring-2 ring-foreground/25 dark:bg-white/20 dark:ring-white/35"
            : "text-foreground",
        )}
      >
        <Layers className="h-[19px] w-[19px]" strokeWidth={2.1} aria-hidden />
        {activeCount > 0 && (
          <span
            aria-hidden
            className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-cta px-1 text-[10px] font-bold leading-none tabular-nums text-cta-foreground shadow-sm ring-2 ring-background"
          >
            {activeCount}
          </span>
        )}
      </button>

      {isDialogOpen && (
        <div
          id={popoverId}
          role="dialog"
          aria-labelledby={headingId}
          className="glass-card-elevated fixed bottom-[calc(96px+env(safe-area-inset-bottom,0px))] right-[calc(max(12px,env(safe-area-inset-right,0px))+64px)] z-30 max-h-[calc(100dvh-184px)] w-[min(312px,calc(100vw-88px))] overflow-y-auto rounded-[1.5rem] p-3.5 text-foreground scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent md:bottom-[calc(186px+env(safe-area-inset-bottom,0px))] md:max-h-[calc(100dvh-210px)] md:w-[324px]"
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-border/60">
            <div>
              <h2
                id={headingId}
                className="text-sm font-semibold leading-tight text-foreground"
              >
                Camadas de mobilidade
              </h2>
              <p className="mt-0.5 text-[11px] text-foreground/75">
                Carregadas sob demanda no mapa
              </p>
            </div>
            <div className="flex items-center gap-1">
              {activeCount > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="glass-interactive inline-flex min-h-11 items-center rounded-full px-2.5 text-xs font-semibold text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Limpar
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                aria-label="Fechar seletor de camadas"
                className="glass-interactive flex min-h-11 min-w-11 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>

          <ul className="mt-2 space-y-1.5" role="list">
            {LAYER_ITEMS.map(({ key, label, subtitle, swatchClass, Icon, unit }) => {
              const enabled = layers[key];
              const status = layerStatus[key];
              const statusText = !enabled
                ? subtitle
                : status.isLoading
                  ? "Carregando…"
                  : status.isError
                    ? "Indisponível agora"
                    : status.count !== null
                      ? `${status.count} ${unit}`
                      : subtitle;

              return (
                <li key={key} className="rounded-2xl bg-foreground/[0.04] dark:bg-white/[0.04]">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() => onToggleLayer(key)}
                    className="glass-interactive flex min-h-12 w-full items-center justify-between gap-2.5 rounded-2xl px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.07] text-foreground dark:bg-white/[0.09]">
                        <Icon className="h-4 w-4" aria-hidden />
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-popover",
                            swatchClass,
                          )}
                          aria-hidden
                        />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-foreground">
                          {label}
                        </span>
                        <span
                          className={cn(
                            "mt-0.5 flex items-center gap-1 truncate text-[11px] tabular-nums",
                            enabled && status.isError
                              ? "font-medium text-destructive"
                              : "text-foreground/75",
                          )}
                        >
                          {enabled && status.isFetching && (
                            <Loader2
                              className="h-3 w-3 shrink-0 animate-spin motion-reduce:animate-none"
                              aria-hidden
                            />
                          )}
                          <span className="truncate">{statusText}</span>
                        </span>
                      </span>
                    </span>

                    <span
                      aria-hidden
                      data-state={enabled ? "checked" : "unchecked"}
                      className="glass-switch pointer-events-none"
                    >
                      <span className="glass-switch-thumb" />
                    </span>
                  </button>

                  {key === "bikeStations" && enabled && (
                    <div
                      className="flex flex-wrap gap-1.5 px-2.5 pb-2.5 pt-1"
                      role="group"
                      aria-label="Filtrar estações Bike Brasília"
                    >
                      {BIKE_FILTER_OPTIONS.map((option) => {
                        const selected = bikeFilter === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onChangeBikeFilter(option.id)}
                            className={cn(
                              "glass-interactive inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              selected
                                ? "bg-foreground text-background shadow-xs"
                                : "border border-border/70 bg-background/60 text-foreground/85 hover:text-foreground",
                            )}
                          >
                            {option.electric && (
                              <Zap className="h-3 w-3 shrink-0" aria-hidden />
                            )}
                            <span>{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
