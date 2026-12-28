"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bike,
  Building2,
  CreditCard,
  GraduationCap,
  HeartPulse,
  Landmark,
  LocateFixed,
  MapPin,
  MapPinOff,
  Navigation,
  ParkingSquare,
  RefreshCw,
  ShoppingBasket,
  TrainFront,
  Trees,
  Zap,
  Bus,
  type LucideIcon,
} from "lucide-react";
import { useGeolocation } from "@/lib/hooks/useGeolocation";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import { getErrorMessage } from "@/lib/transport/hooks";
import { HttpError } from "@/lib/transport/http";
import type { Place } from "@/lib/transport/journeys";
import {
  getNearbyPlaces,
  nearbyStations,
  walkingLabel,
  type NearbyKind,
  type NearbyPlace,
} from "@/lib/transport/nearby";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import { usePageVisible } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import NextDepartures, { LIVE_STOPS } from "./sheet/NextDepartures";

const MAX_LINES_SHOWN = 6;
const MAX_STOPS_SHOWN = 5;

type NearbyCategoryId = "transit" | "bikes" | "sba" | "terminals" | "pois" | "all";

interface NearbyCategoryConfig {
  id: NearbyCategoryId;
  label: string;
  kinds: readonly NearbyKind[];
  radius: number;
  limit: number;
  radiusLabel: string;
  emptyLabel: string;
}

const NEARBY_CATEGORIES: readonly NearbyCategoryConfig[] = [
  {
    id: "transit",
    label: "Transporte",
    kinds: ["bus"],
    radius: 700,
    limit: 30,
    radiusLabel: "Paradas até 700 m",
    emptyLabel: "Nenhuma parada ou estação encontrada a até 700 m daqui.",
  },
  {
    id: "bikes",
    label: "Bikes",
    kinds: ["bike", "rack"],
    radius: 1200,
    limit: 12,
    radiusLabel: "Bikes e bicicletários até 1,2 km",
    emptyLabel: "Nenhuma estação Bike Brasília ou bicicletário encontrado a até 1,2 km.",
  },
  {
    id: "sba",
    label: "Cartão SBA",
    kinds: ["sba"],
    radius: 2000,
    limit: 12,
    radiusLabel: "Postos SBA até 2 km",
    emptyLabel: "Nenhum posto do Cartão Mobilidade (SBA) encontrado a até 2 km.",
  },
  {
    id: "terminals",
    label: "Terminais",
    kinds: ["terminal"],
    radius: 2000,
    limit: 10,
    radiusLabel: "Terminais até 2 km",
    emptyLabel: "Nenhum terminal ou estação BRT encontrado a até 2 km.",
  },
  {
    id: "pois",
    label: "Locais DF",
    kinds: ["poi"],
    radius: 1500,
    limit: 12,
    radiusLabel: "Locais públicos até 1,5 km",
    emptyLabel: "Nenhum local público encontrado a até 1,5 km daqui.",
  },
  {
    id: "all",
    label: "Tudo",
    kinds: ["bus", "metro", "bike", "rack", "sba", "terminal"],
    radius: 1200,
    limit: 16,
    radiusLabel: "Mobilidade até 1,2 km",
    emptyLabel: "Nenhum ponto de mobilidade encontrado por perto.",
  },
];

function getPoiIcon(category?: string): LucideIcon {
  switch (category) {
    case "health":
      return HeartPulse;
    case "park":
      return Trees;
    case "market":
      return ShoppingBasket;
    case "culture":
      return Landmark;
    case "school":
      return GraduationCap;
    default:
      return MapPin;
  }
}

function toPlannerPlace(place: NearbyPlace): Place {
  const kind =
    place.kind === "terminal"
      ? "terminal"
      : place.kind === "poi"
        ? "poi"
        : place.kind === "metro"
          ? "metro"
          : place.kind === "bus"
            ? "bus"
            : "address";
  return {
    id: place.id,
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    kind,
    ...(place.stationCode ? { stationCode: place.stationCode } : {}),
    ...(place.typeLabel ? { typeLabel: place.typeLabel } : {}),
    ...(place.categoryLabel ? { categoryLabel: place.categoryLabel } : {}),
    ...(place.address ? { address: place.address } : {}),
  };
}

function NearbySkeleton() {
  return (
    <div className="space-y-2.5" role="status">
      {[0, 1].map((i) => (
        <div key={i} className="glass-card rounded-[1.25rem] p-3.5">
          <div className="flex items-center gap-3">
            <div
              className="skeleton-shimmer h-9 w-9 shrink-0 rounded-xl"
              aria-hidden
            />
            <div className="flex-1 space-y-1.5">
              <div
                className="skeleton-shimmer h-4 w-3/4 rounded-md"
                aria-hidden
              />
              <div
                className="skeleton-shimmer h-3 w-1/3 rounded-md"
                aria-hidden
              />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <div
              className="skeleton-shimmer h-11 w-16 rounded-full"
              aria-hidden
            />
            <div
              className="skeleton-shimmer h-11 w-16 rounded-full"
              aria-hidden
            />
            <div
              className="skeleton-shimmer h-11 w-16 rounded-full"
              aria-hidden
            />
          </div>
        </div>
      ))}
      <span className="sr-only">Procurando pontos próximos…</span>
    </div>
  );
}

/**
 * Nearby stops, stations, Bike Brasília, SBA posts, terminals, racks, and public POIs.
 * Location is requested only when asked, unless already granted on an earlier visit.
 */
export default function NearbyPanel({
  onOpenLine,
  onOpenStation,
  onOpenStopBoard,
  onFocusLocation,
  onPlanToPlace,
  hideHeading = false,
}: {
  onOpenLine: (line: string, stopId?: number) => void;
  onOpenStation: (code: string, name: string) => void;
  onOpenStopBoard?: (stop: FavoriteStop) => void;
  onFocusLocation?: (lat: number, lng: number) => void;
  onPlanToPlace?: (place: Place) => void;
  hideHeading?: boolean;
}) {
  const geo = useGeolocation({ autoLocateWhenGranted: true });
  const [categoryId, setCategoryId] = useState<NearbyCategoryId>("transit");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [allStops, setAllStops] = useState(false);
  const visible = usePageVisible();

  const category =
    NEARBY_CATEGORIES.find((item) => item.id === categoryId) ??
    NEARBY_CATEGORIES[0];

  const position = geo.position;
  // Rounded so small GPS jitter does not trigger redundant network requests.
  const key: readonly [string, string] | null = position
    ? [position.lat.toFixed(3), position.lng.toFixed(3)]
    : null;
  const kindsKey = `${category.id}:${category.kinds.join(",")}`;

  const query = useQuery({
    queryKey: transportQueryKeys.nearby.around(key, kindsKey),
    queryFn: ({ signal }) =>
      getNearbyPlaces(
        position!.lat,
        position!.lng,
        {
          radius: category.radius,
          limit: category.limit,
          kinds: category.kinds,
        },
        signal,
      ),
    enabled: Boolean(position) && visible,
    staleTime: category.id === "bikes" || category.id === "all" ? 30_000 : 60_000,
    refetchInterval: visible ? 120_000 : false,
  });

  const places = query.data?.places ?? [];
  const isTransit = category.id === "transit";
  const hiddenStops = isTransit && !allStops ? Math.max(0, places.length - MAX_STOPS_SHOWN) : 0;
  const shown: NearbyPlace[] = [
    ...(isTransit && position && query.data ? nearbyStations(position.lat, position.lng, category.radius).slice(0, 2) : []),
    ...places.slice(0, places.length - hiddenStops),
  ].sort((a, b) => a.distanceMeters - b.distanceMeters);

  const isRefreshingLocation = geo.isLocating && geo.status === "ready";

  return (
    <section
      className={hideHeading ? undefined : "mt-5"}
      aria-label="Perto de você"
    >
      {(!hideHeading || geo.status === "ready") && (
        <div className="mb-2 flex items-center justify-between gap-2">
          {!hideHeading ? (
            <h3 className="text-xs font-semibold text-foreground/75">
              Perto de você
            </h3>
          ) : (
            <span className="text-xs font-medium text-foreground/70">
              {category.radiusLabel}
            </span>
          )}
          {geo.status === "ready" && (
            <button
              type="button"
              onClick={() => geo.refresh()}
              disabled={geo.isLocating}
              className="glass-pill glass-interactive inline-flex min-h-11 items-center gap-1.5 px-3 text-xs font-semibold text-foreground disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  (isRefreshingLocation || query.isFetching) &&
                    "animate-spin motion-reduce:animate-none",
                )}
                aria-hidden
              />
              <span>
                {isRefreshingLocation
                  ? "Atualizando…"
                  : "Atualizar localização"}
              </span>
            </button>
          )}
        </div>
      )}

      {geo.status === "ready" && (
        <div
          className="scrollbar-none -mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
          role="group"
          aria-label="Filtrar pontos próximos por categoria"
        >
          {NEARBY_CATEGORIES.map((item) => {
            const active = item.id === category.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setCategoryId(item.id);
                  setExpanded(null);
                  setAllStops(false);
                }}
                className={cn(
                  "glass-interactive inline-flex min-h-11 shrink-0 items-center rounded-full px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-foreground text-background shadow-xs"
                    : "glass-pill text-foreground/85 hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {geo.status !== "ready" && (
        <div className="glass-card rounded-[1.25rem] p-3.5">
          {geo.status === "denied" ? (
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
                  <MapPinOff className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold text-foreground">
                    Localização bloqueada neste navegador
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground/75">
                    Para ver paradas, bikes e serviços próximos, toque no ícone
                    de cadeado ou ajustes na barra de endereço e libere a
                    permissão de localização. Você também pode buscar linhas ou
                    paradas no campo acima.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => geo.locate()}
                disabled={geo.isLocating}
                className="glass-pill glass-interactive flex min-h-11 w-full items-center justify-center gap-2 px-3.5 text-xs font-semibold text-foreground disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RefreshCw
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    geo.isLocating && "animate-spin motion-reduce:animate-none",
                  )}
                  aria-hidden
                />
                <span>
                  {geo.isLocating ? "Verificando permissão…" : "Tentar novamente"}
                </span>
              </button>
            </div>
          ) : (
            <>
              {geo.status === "unavailable" && (
                <p
                  role="alert"
                  className="mb-2.5 text-sm text-foreground/80"
                >
                  {geo.error ??
                    "Não foi possível obter sua localização agora. Confira se o GPS está ativado e tente novamente."}
                </p>
              )}
              <button
                type="button"
                onClick={() => geo.locate()}
                disabled={geo.status === "locating"}
                className="glass-interactive flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <LocateFixed
                  className={cn(
                    "h-4 w-4 shrink-0",
                    geo.status === "locating" &&
                      "animate-pulse motion-reduce:animate-none",
                  )}
                  aria-hidden
                />
                <span>
                  {geo.status === "locating"
                    ? "Localizando você…"
                    : geo.status === "unavailable"
                      ? "Tentar novamente"
                      : "Ver pontos perto de mim"}
                </span>
              </button>
            </>
          )}
        </div>
      )}

      {geo.status === "ready" && geo.error && (
        <p
          role="alert"
          className="mb-2.5 rounded-xl border border-amber-700/25 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200"
        >
          {geo.error}
        </p>
      )}

      {((geo.status === "ready" && query.isLoading) ||
        geo.status === "locating") && (
        <div className="mt-2.5">
          <NearbySkeleton />
        </div>
      )}

      {geo.status === "ready" && query.error && (
        <div
          role="alert"
          className="glass-card rounded-[1.25rem] p-3.5 text-sm text-foreground/80"
        >
          <p>
            {/* The server only refuses a point outside its area. */}
            {query.error instanceof HttpError && query.error.status === 400
              ? "Você está fora da área do Antiwalk, que atende o Distrito Federal. Busque uma linha ou parada no campo acima."
              : getErrorMessage(query.error)}
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="glass-pill glass-interactive mt-2.5 inline-flex min-h-11 items-center gap-1.5 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            <span>Tentar novamente</span>
          </button>
        </div>
      )}

      {geo.status === "ready" && query.data && shown.length === 0 && (
        <p className="glass-card rounded-[1.25rem] p-3.5 text-sm text-foreground/80">
          {category.emptyLabel}
        </p>
      )}

      {shown.length > 0 && (
        <ul className="space-y-2.5">
          {shown.map((place) => {
            if (place.kind === "bus" || place.kind === "metro") {
              const isMetro = place.kind === "metro";
              const placeLines = place.lines ?? [];
              const isOpen = expanded === place.id;
              const lines = isOpen
                ? placeLines
                : placeLines.slice(0, MAX_LINES_SHOWN);
              const hiddenCount = placeLines.length - MAX_LINES_SHOWN;
              const primaryLine = placeLines[0];
              const hasStopBoard =
                !isMetro &&
                typeof place.stopId === "number" &&
                Number.isSafeInteger(place.stopId) &&
                place.stopId > 0 &&
                Boolean(onOpenStopBoard);
              const canOpenRow = isMetro
                ? Boolean(place.stationCode)
                : Boolean(primaryLine) || hasStopBoard;

              const openStopBoardForPlace = () => {
                if (!hasStopBoard || !onOpenStopBoard || !place.stopId) return;
                onOpenStopBoard({
                  stopId: place.stopId,
                  name: place.name,
                  lat: place.lat,
                  lng: place.lng,
                  lines: placeLines,
                  distanceMeters: place.distanceMeters,
                });
              };

              return (
                <li key={place.id} className="glass-card rounded-[1.25rem] p-3">
                  <button
                    type="button"
                    disabled={!canOpenRow}
                    onClick={() => {
                      if (isMetro && place.stationCode) {
                        onOpenStation(place.stationCode, place.name);
                      } else if (hasStopBoard) {
                        openStopBoardForPlace();
                      } else if (primaryLine) {
                        onOpenLine(primaryLine, place.stopId);
                      }
                    }}
                    className="glass-interactive flex min-h-11 w-full items-center gap-3 rounded-xl px-1.5 py-1 text-left disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
                      {isMetro ? (
                        <TrainFront className="h-4 w-4" aria-hidden />
                      ) : (
                        <Bus className="h-4 w-4" aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-semibold text-foreground">
                        {place.name}
                      </span>
                      <span className="mt-0.5 block text-xs font-medium text-foreground/75">
                        {walkingLabel(place.distanceMeters)}
                        {isMetro ? " · estação de metrô" : ""}
                      </span>
                      {hasStopBoard && place.stopId && (
                        <NextDepartures stopId={place.stopId} live={places.indexOf(place) < LIVE_STOPS} fallback="Ver chegadas" />
                      )}
                    </span>
                  </button>

                  {!isMetro && placeLines.length > 0 && (
                    <div
                      className="mt-2.5 flex flex-wrap gap-2"
                      role="group"
                      aria-label={`Linhas em ${place.name}`}
                    >
                      {lines.map((line) => (
                        <button
                          key={line}
                          type="button"
                          onClick={() => onOpenLine(line, place.stopId)}
                          className="glass-pill glass-interactive inline-flex min-h-11 min-w-11 items-center justify-center px-3.5 text-xs font-bold tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {line}
                        </button>
                      ))}
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={
                            isOpen
                              ? `Mostrar menos linhas da parada ${place.name}`
                              : `Mostrar mais ${hiddenCount} ${hiddenCount === 1 ? "linha" : "linhas"} da parada ${place.name}`
                          }
                          onClick={() => setExpanded(isOpen ? null : place.id)}
                          className="glass-pill glass-interactive inline-flex min-h-11 items-center justify-center px-3.5 text-xs font-semibold text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {isOpen ? "Menos" : `+${hiddenCount}`}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            }

            if (place.kind === "bike") {
              const bikes = place.bikesAvailable ?? 0;
              const electric = place.electricBikesAvailable ?? 0;
              const docks = place.docksAvailable ?? 0;
              const inactive = place.isRenting === false;

              return (
                <li key={place.id} className="glass-card rounded-[1.25rem] p-3">
                  <button
                    type="button"
                    onClick={() => onFocusLocation?.(place.lat, place.lng)}
                    className="glass-interactive flex min-h-11 w-full items-start gap-3 rounded-xl px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                        inactive
                          ? "bg-foreground/[0.08] text-foreground/60 dark:bg-white/[0.1]"
                          : bikes > 0
                            ? "bg-emerald-500/18 text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-200"
                            : "bg-destructive/15 text-destructive",
                      )}
                    >
                      <Bike className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-semibold text-foreground">
                        {place.name}
                      </span>
                      {place.address && (
                        <span className="mt-0.5 line-clamp-1 block text-xs text-foreground/70">
                          {place.address}
                        </span>
                      )}
                      <span className="mt-0.5 block text-xs font-medium text-foreground/75">
                        {walkingLabel(place.distanceMeters)} · Bike Brasília
                      </span>
                    </span>
                  </button>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {inactive ? (
                      <span className="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-1 text-[11px] font-semibold text-foreground/75 dark:bg-white/[0.1]">
                        Indisponível
                      </span>
                    ) : (
                      <>
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums",
                            bikes > 0
                              ? "bg-emerald-500/18 text-emerald-950 dark:bg-emerald-400/20 dark:text-emerald-200"
                              : "bg-destructive/15 text-destructive",
                          )}
                        >
                          {bikes} {bikes === 1 ? "bike" : "bikes"}
                        </span>
                        {electric > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-amber-950 dark:bg-amber-400/20 dark:text-amber-200">
                            <Zap className="h-3 w-3 shrink-0" aria-hidden />
                            <span>
                              {electric} {electric === 1 ? "elétrica" : "elétricas"}
                            </span>
                          </span>
                        )}
                      </>
                    )}
                    <span className="inline-flex items-center rounded-full bg-foreground/[0.07] px-2.5 py-1 text-[11px] font-semibold tabular-nums text-foreground/85 dark:bg-white/[0.09]">
                      {docks} {docks === 1 ? "vaga" : "vagas"}
                    </span>
                    {onPlanToPlace && (
                      <button
                        type="button"
                        onClick={() => onPlanToPlace(toPlannerPlace(place))}
                        className="glass-pill glass-interactive ml-auto inline-flex min-h-11 items-center gap-1 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>Ir para</span>
                      </button>
                    )}
                  </div>
                </li>
              );
            }

            if (place.kind === "sba") {
              return (
                <li key={place.id} className="glass-card rounded-[1.25rem] p-3">
                  <button
                    type="button"
                    onClick={() => onFocusLocation?.(place.lat, place.lng)}
                    className="glass-interactive flex min-h-11 w-full items-start gap-3 rounded-xl px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/18 text-blue-900 dark:bg-blue-400/20 dark:text-blue-200">
                      <CreditCard className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-semibold text-foreground">
                        {place.name}
                      </span>
                      <span className="mt-0.5 block text-xs font-medium text-foreground/75">
                        {walkingLabel(place.distanceMeters)} · Posto SBA
                      </span>
                    </span>
                  </button>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {place.issuesCard && (
                      <span className="inline-flex items-center rounded-full bg-blue-500/18 px-2.5 py-1 text-[11px] font-semibold text-blue-950 dark:bg-blue-400/20 dark:text-blue-200">
                        Emite cartão
                      </span>
                    )}
                    {place.sellsCard && (
                      <span className="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-1 text-[11px] font-semibold text-foreground dark:bg-white/[0.1]">
                        Recarga / Venda
                      </span>
                    )}
                    {onPlanToPlace && (
                      <button
                        type="button"
                        onClick={() => onPlanToPlace(toPlannerPlace(place))}
                        className="glass-pill glass-interactive ml-auto inline-flex min-h-11 items-center gap-1 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>Ir para</span>
                      </button>
                    )}
                  </div>
                </li>
              );
            }

            const isTerminal = place.kind === "terminal";
            const isRack = place.kind === "rack";
            const Icon: LucideIcon = isTerminal
              ? Building2
              : isRack
                ? ParkingSquare
                : getPoiIcon(place.category);
            const badgeLabel = isTerminal
              ? place.typeLabel || "Terminal"
              : isRack
                ? "Bicicletário"
                : place.categoryLabel || "Local DF";

            return (
              <li key={place.id} className="glass-card rounded-[1.25rem] p-3">
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => onFocusLocation?.(place.lat, place.lng)}
                    className="glass-interactive flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-xl px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                        isTerminal
                          ? "bg-indigo-500/18 text-indigo-900 dark:bg-indigo-400/20 dark:text-indigo-200"
                          : isRack
                            ? "bg-teal-500/18 text-teal-900 dark:bg-teal-400/20 dark:text-teal-200"
                            : "bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]",
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-semibold text-foreground">
                        {place.name}
                      </span>
                      {place.address && (
                        <span className="mt-0.5 line-clamp-1 block text-xs text-foreground/70">
                          {place.address}
                        </span>
                      )}
                      <span className="mt-0.5 block text-xs font-medium text-foreground/75">
                        {walkingLabel(place.distanceMeters)} · {badgeLabel}
                      </span>
                    </span>
                  </button>

                  {onPlanToPlace && (
                    <button
                      type="button"
                      onClick={() => onPlanToPlace(toPlannerPlace(place))}
                      aria-label={`Planejar rota para ${place.name}`}
                      className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span>Ir</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hiddenStops > 0 && (
        <button
          type="button"
          onClick={() => setAllStops(true)}
          className="glass-pill glass-interactive mt-2.5 flex min-h-11 w-full items-center justify-center px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {hiddenStops === 1 ? "Mostrar mais 1 parada" : `Mostrar mais ${hiddenStops} paradas`}
        </button>
      )}
    </section>
  );
}
