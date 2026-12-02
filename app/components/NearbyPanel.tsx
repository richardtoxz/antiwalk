"use client";

import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bus, LocateFixed, MapPinOff, RefreshCw, TrainFront } from "lucide-react";
import { getErrorMessage } from "@/lib/transport/hooks";
import { getNearbyPlaces, walkingLabel, type NearbyPlace } from "@/lib/transport/nearby";
import { usePageVisible } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";

type Position = { lat: number; lng: number };
type LocateState = "idle" | "locating" | "denied" | "unavailable" | "ready";

const MAX_LINES_SHOWN = 6;

function NearbySkeleton() {
  return (
    <div className="space-y-2.5" role="status">
      {[0, 1].map((i) => (
        <div key={i} className="glass-card rounded-[1.25rem] p-3.5">
          <div className="flex items-center gap-3">
            <div className="skeleton-shimmer h-9 w-9 shrink-0 rounded-xl" aria-hidden />
            <div className="flex-1 space-y-1.5">
              <div className="skeleton-shimmer h-4 w-3/4 rounded-md" aria-hidden />
              <div className="skeleton-shimmer h-3 w-1/3 rounded-md" aria-hidden />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <div className="skeleton-shimmer h-11 w-16 rounded-full" aria-hidden />
            <div className="skeleton-shimmer h-11 w-16 rounded-full" aria-hidden />
            <div className="skeleton-shimmer h-11 w-16 rounded-full" aria-hidden />
          </div>
        </div>
      ))}
      <span className="sr-only">Procurando paradas próximas…</span>
    </div>
  );
}

/**
 * Stops and stations around the person. Location is requested only when asked,
 * unless the browser already granted permission on an earlier visit.
 */
export default function NearbyPanel({
  onOpenLine,
  onOpenStation,
  hideHeading = false,
}: {
  onOpenLine: (line: string, stopId?: number) => void;
  onOpenStation: (code: string, name: string) => void;
  hideHeading?: boolean;
}) {
  const [state, setState] = useState<LocateState>("idle");
  const [position, setPosition] = useState<Position | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const visible = usePageVisible();

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setState("unavailable");
      return;
    }
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      (result) => {
        setPosition({ lat: result.coords.latitude, lng: result.coords.longitude });
        setState("ready");
      },
      (error) => setState(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    navigator.permissions?.query({ name: "geolocation" as PermissionName })
      .then((status) => { if (!cancelled && status.state === "granted") locate(); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [locate]);

  // Rounded so small GPS jitter does not trigger redundant network requests.
  const key = position ? [position.lat.toFixed(3), position.lng.toFixed(3)] : null;
  const query = useQuery({
    queryKey: ["nearby", key],
    queryFn: ({ signal }) => getNearbyPlaces(position!.lat, position!.lng, signal),
    enabled: Boolean(position) && visible,
    staleTime: 60000,
    refetchInterval: visible ? 120000 : false,
  });

  const places = query.data?.places ?? [];
  const shown: NearbyPlace[] = [
    ...places.filter((p) => p.kind === "metro").slice(0, 2),
    ...places.filter((p) => p.kind === "bus").slice(0, 5),
  ].sort((a, b) => a.distanceMeters - b.distanceMeters);

  return (
    <section className={hideHeading ? undefined : "mt-5"} aria-label="Perto de você">
      {!hideHeading && (
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Perto de você</h3>
      )}

      {state !== "ready" && (
        <div className="glass-card rounded-[1.25rem] p-3.5">
          {state === "denied" ? (
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
                <MapPinOff className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold text-foreground">Localização bloqueada neste navegador</p>
                <p className="mt-1 text-xs leading-relaxed text-foreground/75">
                  Para ver as paradas próximas, toque no ícone de cadeado ou ajustes na barra de endereço e libere a
                  permissão de localização. Você também pode buscar linhas ou paradas no campo acima.
                </p>
              </div>
            </div>
          ) : state === "unavailable" ? (
            <p className="mb-2.5 text-sm text-foreground/80">
              Não foi possível obter sua localização agora. Confira se o GPS está ativado e tente novamente.
            </p>
          ) : null}

          {state !== "denied" && (
            <button
              type="button"
              onClick={locate}
              disabled={state === "locating"}
              className="glass-interactive flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LocateFixed className={cn("h-4 w-4 shrink-0", state === "locating" && "animate-pulse motion-reduce:animate-none")} aria-hidden />
              <span>
                {state === "locating"
                  ? "Localizando você…"
                  : state === "unavailable"
                    ? "Tentar novamente"
                    : "Ver paradas perto de mim"}
              </span>
            </button>
          )}
        </div>
      )}

      {((state === "ready" && query.isLoading) || state === "locating") && (
        <div className="mt-2.5">
          <NearbySkeleton />
        </div>
      )}

      {state === "ready" && query.error && (
        <div role="status" className="glass-card rounded-[1.25rem] p-3.5 text-sm text-foreground/80">
          <p>{getErrorMessage(query.error)}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="glass-pill glass-interactive mt-2.5 inline-flex min-h-11 items-center gap-1.5 px-3.5 text-xs font-semibold text-foreground"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            <span>Tentar novamente</span>
          </button>
        </div>
      )}

      {state === "ready" && query.data && shown.length === 0 && (
        <p className="glass-card rounded-[1.25rem] p-3.5 text-sm text-foreground/80">
          Nenhuma parada encontrada a até 700 m daqui. Use a busca acima para consultar qualquer linha.
        </p>
      )}

      {shown.length > 0 && (
        <ul className="space-y-2.5">
          {shown.map((place) => {
            const isMetro = place.kind === "metro";
            const isOpen = expanded === place.id;
            const lines = isOpen ? place.lines : place.lines.slice(0, MAX_LINES_SHOWN);
            const primaryLine = place.lines[0];
            const canOpenRow = isMetro ? Boolean(place.stationCode) : Boolean(primaryLine);

            return (
              <li key={place.id} className="glass-card rounded-[1.25rem] p-3">
                <button
                  type="button"
                  disabled={!canOpenRow}
                  onClick={() => {
                    if (isMetro && place.stationCode) {
                      onOpenStation(place.stationCode, place.name);
                    } else if (primaryLine) {
                      onOpenLine(primaryLine, place.stopId);
                    }
                  }}
                  className="glass-interactive flex min-h-11 w-full items-center gap-3 rounded-xl px-1.5 py-1 text-left disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
                    {isMetro ? <TrainFront className="h-4 w-4" aria-hidden /> : <Bus className="h-4 w-4" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm font-semibold text-foreground">{place.name}</span>
                    <span className="mt-0.5 block text-xs font-medium text-foreground/75">
                      {walkingLabel(place.distanceMeters)}
                      {isMetro ? " · estação de metrô" : ""}
                    </span>
                  </span>
                </button>

                {!isMetro && place.lines.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label={`Linhas em ${place.name}`}>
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
                    {place.lines.length > MAX_LINES_SHOWN && (
                      <button
                        type="button"
                        onClick={() => setExpanded(isOpen ? null : place.id)}
                        className="glass-pill glass-interactive inline-flex min-h-11 items-center justify-center px-3.5 text-xs font-semibold text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {isOpen ? "Menos" : `+${place.lines.length - MAX_LINES_SHOWN}`}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
