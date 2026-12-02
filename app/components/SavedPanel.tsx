"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bus, Check, Star, TrainFront, X } from "lucide-react";
import { recentsStore } from "@/lib/navigation/selection-store";
import type { SearchSelection } from "@/lib/transport/types";
import NearbyPanel from "./NearbyPanel";

export interface SavedPanelProps {
  favorites: SearchSelection[];
  onSelectResult: (result: SearchSelection) => void;
  onToggleFavorite?: (item: SearchSelection) => void;
  onOpenNearbyLine?: (line: string, stopId?: number) => void;
  onOpenNearbyStation?: (code: string, name: string) => void;
  onClose?: () => void;
}

function SelectionIcon({ type }: { type: SearchSelection["type"] }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
      {type === "line" ? <Bus className="h-4 w-4" aria-hidden /> : <TrainFront className="h-4 w-4" aria-hidden />}
    </span>
  );
}

export default function SavedPanel({
  favorites,
  onSelectResult,
  onToggleFavorite,
  onOpenNearbyLine,
  onOpenNearbyStation,
  onClose,
}: SavedPanelProps) {
  const recents = useSyncExternalStore(recentsStore.subscribe, recentsStore.read, recentsStore.readOnServer).slice(0, 6);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const announceStatus = useCallback((message: string) => {
    setStatusMessage(message);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      statusTimerRef.current = null;
      setStatusMessage(null);
    }, 2500);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold leading-tight text-foreground">Salvos</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar salvos"
            className="touch-target glass-pill glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>

      {statusMessage && (
        <p
          role="status"
          aria-live="polite"
          className="glass-pill mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
        >
          <Check className="h-3.5 w-3.5 text-amber-800 dark:text-cta" aria-hidden />
          <span>{statusMessage}</span>
        </p>
      )}

      <section className="mt-4" aria-label="Favoritos">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Favoritos</h3>
        {favorites.length === 0 ? (
          <div className="glass-card flex items-start gap-3 rounded-[1.25rem] p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
              <Star className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">Nenhum favorito salvo</p>
              <p className="mt-0.5 text-xs leading-relaxed text-foreground/75">
                Abra uma linha de ônibus ou estação do metrô e toque na estrela para acessar rápido por aqui.
              </p>
            </div>
          </div>
        ) : (
          <ul className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
            {favorites.map((item) => (
              <li key={item.id} className="flex items-center gap-1 pr-1.5">
                <button
                  type="button"
                  onClick={() => onSelectResult(item)}
                  className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] dark:hover:bg-white/[0.05] dark:active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <SelectionIcon type={item.type} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{item.title}</span>
                    <span className="block truncate text-xs text-foreground/75">{item.subtitle}</span>
                  </span>
                </button>
                {onToggleFavorite && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleFavorite(item);
                      announceStatus(`${item.title} removido dos favoritos`);
                    }}
                    aria-label={`Remover ${item.title} dos favoritos`}
                    title="Remover dos favoritos"
                    className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-amber-700 hover:bg-destructive/10 hover:text-destructive dark:text-cta dark:hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Star className="h-4 w-4 fill-current" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-5" aria-label="Buscas recentes">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Buscas recentes</h3>
        {recents.length === 0 ? (
          <p className="glass-card rounded-[1.25rem] px-3.5 py-3 text-xs leading-relaxed text-foreground/75">
            Suas linhas e estações buscadas recentemente aparecerão aqui.
          </p>
        ) : (
          <ul className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
            {recents.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelectResult(item)}
                  className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] dark:hover:bg-white/[0.05] dark:active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <SelectionIcon type={item.type} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{item.title}</span>
                    <span className="block truncate text-xs text-foreground/75">{item.subtitle}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {onOpenNearbyLine && onOpenNearbyStation && (
        <NearbyPanel onOpenLine={onOpenNearbyLine} onOpenStation={onOpenNearbyStation} />
      )}
    </div>
  );
}
