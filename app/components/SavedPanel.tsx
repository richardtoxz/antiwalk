"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BellRing,
  Briefcase,
  Bus,
  BusFront,
  Check,
  Home,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Pencil,
  Star,
  TrainFront,
  Trash2,
  X,
} from "lucide-react";
import {
  readFavoriteStops,
  readFavoriteStopsOnServer,
  removeFavoriteStop,
  subscribeFavoriteStops,
  type FavoriteStop,
} from "@/lib/navigation/favorite-stops";
import type { ToggleFavoriteResult } from "@/lib/navigation/favorites";
import {
  clearSavedPlace,
  readSavedPlaces,
  readSavedPlacesOnServer,
  saveSavedPlace,
  subscribeSavedPlaces,
  type SavedPlaceSlot,
} from "@/lib/navigation/saved-places";
import { recentsStore } from "@/lib/navigation/selection-store";
import { cancelBoardingAlert, type BoardingAlert } from "@/lib/transport/boarding-alerts";
import { getPlaces, localTime, placeKindLabel, type Place } from "@/lib/transport/journeys";
import { pushErrorMessage } from "@/lib/transport/push";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import { getStopBoardArrivals, nextDeparturesLabel, stopBoardQueryKey } from "@/lib/transport/stop-board";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import type { SearchSelection } from "@/lib/transport/types";
import { useBoardingAlerts } from "./sheet/BoardingAlerts";
import { useTransientStatus } from "./sheet/useTransientStatus";

export interface SavedPanelProps {
  favorites: SearchSelection[];
  onSelectResult: (result: SearchSelection) => void;
  onToggleFavorite?: (item: SearchSelection) => ToggleFavoriteResult | void;
  onOpenNearby?: () => void;
  onOpenStopBoard?: (stop: FavoriteStop) => void;
  onPlanToPlace?: (place: Place) => void;
  onPickSavedPlace?: (slot: SavedPlaceSlot) => void;
  onClose?: () => void;
}

const SLOT_META: Record<SavedPlaceSlot, { label: string; emptyHint: string; Icon: typeof Home }> = {
  home: {
    label: "Casa",
    emptyHint: "Toque para salvar seu endereço",
    Icon: Home,
  },
  work: {
    label: "Trabalho",
    emptyHint: "Toque para salvar seu destino diário",
    Icon: Briefcase,
  },
};

// shortcut: one request per stop each minute, so only the first ones show times. A batch endpoint lifts the limit.
const LIVE_SAVED_STOPS = 5;

/** The next departures of a saved stop, or its lines while they are not known. */
function SavedStopSubtitle({ stop, live }: { stop: FavoriteStop; live: boolean }) {
  const now = useVisibleClock();
  const visible = usePageVisible();
  const query = useQuery({
    queryKey: stopBoardQueryKey(stop.stopId),
    queryFn: ({ signal }) => getStopBoardArrivals(stop.stopId, signal),
    enabled: live && visible,
    staleTime: 30_000,
    refetchInterval: visible ? 60_000 : false,
    retry: false,
  });
  const preview = stop.lines.slice(0, 4);
  const extra = stop.lines.length - preview.length;
  const label =
    nextDeparturesLabel(query.data?.arrivals ?? [], now) ||
    (preview.length > 0
      ? `${preview.join(" · ")}${extra > 0 ? ` +${extra}` : ""}`
      : "Ver painel de chegadas");
  return <span className="block truncate text-xs tabular-nums text-foreground/75">{label}</span>;
}

/** The boarding alerts that are on, so they can be turned off from anywhere. */
function ActiveAlerts({ onNotice }: { onNotice: (message: string) => void }) {
  const now = useVisibleClock();
  const { data = [], refresh } = useBoardingAlerts();
  const alerts = data.filter(({ expiresAt }) => Date.parse(expiresAt) > now);
  if (!alerts.length) return null;

  const cancel = async (alert: BoardingAlert) => {
    try {
      await cancelBoardingAlert(alert);
      onNotice(`Aviso da linha ${alert.line} cancelado`);
    } catch (failure) {
      onNotice(pushErrorMessage(failure));
    }
    await refresh();
  };

  return (
    <section className="mt-4" aria-label="Avisos ligados">
      <h3 className="mb-2 text-xs font-semibold text-foreground/75">Avisos ligados</h3>
      <ul className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
        {alerts.map((alert) => (
          <li key={alert.id} className="flex items-center gap-3 py-2.5 pl-3.5 pr-1.5">
            <BellRing className="h-4 w-4 shrink-0 text-amber-800 dark:text-cta" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-foreground">
                {alert.line} em {alert.stopName ?? `parada ${alert.stopId}`}
              </span>
              <span className="block truncate text-xs tabular-nums text-foreground/75">
                {alert.expectedAt
                  ? `Sair para o das ${localTime(new Date(alert.expectedAt).toISOString())}${alert.repeat ? ", de seg a sex" : ""}`
                  : `5 min antes de passar, até ${localTime(alert.expiresAt)}`}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void cancel(alert)}
              aria-label={`Cancelar aviso da linha ${alert.line}`}
              className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SelectionIcon({ type }: { type: SearchSelection["type"] }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
      {type === "line" ? <Bus className="h-4 w-4" aria-hidden /> : <TrainFront className="h-4 w-4" aria-hidden />}
    </span>
  );
}

function SavedPlaceEditor({
  slot,
  initialName,
  onSave,
  onPickOnMap,
  onCancel,
}: {
  slot: SavedPlaceSlot;
  initialName: string;
  onSave: (place: Place) => void;
  onPickOnMap?: () => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState(initialName);
  const [searchTerm, setSearchTerm] = useState("");
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    inputRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const trimmed = query.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(trimmed), 400);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const placesQuery = useQuery({
    queryKey: transportQueryKeys.journey.places(searchTerm),
    queryFn: ({ signal }) => getPlaces(searchTerm, signal),
    enabled: searchTerm.length >= 3 && searchTerm.length <= 100,
    staleTime: 300000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const places = searchTerm === trimmed ? (placesQuery.data?.places ?? []).slice(0, 5) : [];
  const label = SLOT_META[slot].label;

  const handleUseCurrentLocation = () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoError("Localização indisponível neste navegador.");
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current) return;
        setLocating(false);
        onSave({
          name: `${label} (localização atual)`,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          kind: "address",
        });
      },
      (err) => {
        if (!mountedRef.current) return;
        setLocating(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Permissão de localização bloqueada."
            : "Não foi possível obter sua localização agora.",
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  return (
    <div className="glass-card mt-2.5 rounded-[1.25rem] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">Definir {label}</span>
        <button
          type="button"
          onClick={onCancel}
          aria-label={`Cancelar edição de ${label}`}
          className="glass-interactive flex min-h-9 min-w-9 items-center justify-center rounded-full text-foreground/75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <input
        ref={inputRef}
        type="text"
        value={query}
        maxLength={100}
        onChange={(e) => {
          setQuery(e.target.value);
          setGeoError(null);
        }}
        placeholder={`Buscar endereço, parada ou estação para ${label}`}
        aria-label={`Buscar lugar para ${label}`}
        className="mt-2 min-h-11 w-full rounded-xl border border-foreground/20 bg-background/60 px-3 text-sm font-medium text-foreground placeholder:font-normal placeholder:text-foreground/65 focus:border-foreground/65 focus:bg-background/85 focus:outline-none focus:ring-2 focus:ring-ring/30"
      />

      <div className="mt-2 flex flex-wrap gap-2">
        {onPickOnMap && (
          <button
            type="button"
            onClick={onPickOnMap}
            className="glass-pill glass-interactive inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Marcar no mapa</span>
          </button>
        )}
        <button
          type="button"
          disabled={locating}
          onClick={handleUseCurrentLocation}
          className="glass-pill glass-interactive inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 px-3 text-xs font-semibold text-foreground disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {locating ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
          ) : (
            <LocateFixed className="h-3.5 w-3.5 shrink-0" aria-hidden />
          )}
          <span>{locating ? "Localizando…" : "Usar local atual"}</span>
        </button>
      </div>

      {geoError && (
        <p role="status" className="mt-2 text-xs font-medium text-amber-900 dark:text-amber-300">
          {geoError}
        </p>
      )}

      {searchTerm.length >= 3 && (placesQuery.isFetching || searchTerm !== trimmed) && (
        <p role="status" className="mt-2 px-1 text-xs text-foreground/75">
          Buscando lugares…
        </p>
      )}

      {places.length > 0 && (
        <ul className="mt-2 divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/40">
          {places.map((place, index) => (
            <li key={place.id ?? `${place.lat}:${place.lng}:${index}`}>
              <button
                type="button"
                onClick={() => onSave(place)}
                className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-foreground/[0.05] dark:hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <MapPin className="h-4 w-4 shrink-0 text-foreground/75" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-foreground">{place.name}</span>
                  <span className="block truncate text-[11px] text-foreground/70">{placeKindLabel(place)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {searchTerm.length >= 3 && searchTerm === trimmed && !placesQuery.isFetching && places.length === 0 && (
        <p className="mt-2 px-1 text-xs text-foreground/75">
          {placesQuery.error
            ? "Busca indisponível agora. Use Marcar no mapa."
            : "Nenhum lugar encontrado. Tente outro nome ou marque no mapa."}
        </p>
      )}
    </div>
  );
}

export default function SavedPanel({
  favorites,
  onSelectResult,
  onToggleFavorite,
  onOpenNearby,
  onOpenStopBoard,
  onPlanToPlace,
  onPickSavedPlace,
  onClose,
}: SavedPanelProps) {
  const recents = useSyncExternalStore(recentsStore.subscribe, recentsStore.read, recentsStore.readOnServer).slice(0, 6);
  const savedPlaces = useSyncExternalStore(subscribeSavedPlaces, readSavedPlaces, readSavedPlacesOnServer);
  const favoriteStops = useSyncExternalStore(
    subscribeFavoriteStops,
    readFavoriteStops,
    readFavoriteStopsOnServer,
  );
  const { message: statusMessage, announce: announceStatus } = useTransientStatus();
  const [editingSlot, setEditingSlot] = useState<SavedPlaceSlot | null>(null);

  const handleSavePlace = (slot: SavedPlaceSlot, place: Place) => {
    const result = saveSavedPlace(slot, place);
    const label = SLOT_META[slot].label;
    setEditingSlot(null);
    if (!result.updated) {
      announceStatus(`Não foi possível salvar ${label}`);
      return;
    }
    announceStatus(
      result.persisted
        ? `${label} salva nos atalhos`
        : `${label} salva apenas nesta sessão (armazenamento indisponível)`,
    );
  };

  const handleClearPlace = (slot: SavedPlaceSlot) => {
    const persisted = clearSavedPlace(slot);
    const label = SLOT_META[slot].label;
    if (editingSlot === slot) setEditingSlot(null);
    announceStatus(persisted ? `${label} removida` : `${label} removida apenas nesta sessão`);
  };

  const handleRemoveFavorite = (item: SearchSelection) => {
    if (!onToggleFavorite) return;
    const result = onToggleFavorite(item);
    if (result && typeof result === "object") {
      if (!result.persisted) {
        announceStatus(`${item.title} removido apenas nesta sessão`);
        return;
      }
      announceStatus(result.saved ? `${item.title} salvo nos favoritos` : `${item.title} removido dos favoritos`);
      return;
    }
    announceStatus(`${item.title} removido dos favoritos`);
  };

  const handleRemoveFavoriteStop = (stop: FavoriteStop) => {
    const persisted = removeFavoriteStop(stop.stopId);
    announceStatus(
      persisted
        ? `${stop.name} removido de Meus Pontos`
        : `${stop.name} removido apenas nesta sessão`,
    );
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold leading-tight text-foreground">Salvos</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar salvos"
            className="touch-target glass-pill glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

      <ActiveAlerts onNotice={announceStatus} />

      <section className="mt-4" aria-label="Lugares rápidos">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Lugares rápidos</h3>
        <div className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
          {(["home", "work"] as const).map((slot) => {
            const place = savedPlaces[slot];
            const { label, emptyHint, Icon } = SLOT_META[slot];
            return (
              <div key={slot} className="flex items-center gap-1 pr-1.5">
                {place ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onPlanToPlace?.(place)}
                      disabled={!onPlanToPlace}
                      className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] dark:hover:bg-white/[0.05] dark:active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cta/20 text-foreground">
                        <Icon className="h-4 w-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-foreground">{label}</span>
                        <span className="block truncate text-xs text-foreground/75">{place.name}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-cta px-2.5 py-1 text-xs font-bold text-cta-foreground">
                        <Navigation className="h-3 w-3" aria-hidden />
                        <span>Ir</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSlot(editingSlot === slot ? null : slot)}
                      aria-label={`Editar ${label}`}
                      title={`Editar ${label}`}
                      className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClearPlace(slot)}
                      aria-label={`Remover ${label}`}
                      title={`Remover ${label}`}
                      className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/70 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingSlot(editingSlot === slot ? null : slot)}
                    className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] dark:hover:bg-white/[0.05] dark:active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">{label}</span>
                      <span className="block truncate text-xs text-foreground/75">{emptyHint}</span>
                    </span>
                    <span className="glass-pill shrink-0 px-2.5 py-1 text-xs font-semibold text-foreground">
                      Definir
                    </span>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {editingSlot && (
          <SavedPlaceEditor
            key={editingSlot}
            slot={editingSlot}
            initialName={savedPlaces[editingSlot]?.name ?? ""}
            onSave={(place) => handleSavePlace(editingSlot, place)}
            onPickOnMap={
              onPickSavedPlace
                ? () => {
                    const target = editingSlot;
                    setEditingSlot(null);
                    onPickSavedPlace(target);
                  }
                : undefined
            }
            onCancel={() => setEditingSlot(null)}
          />
        )}
      </section>

      <section className="mt-5" aria-label="Meus Pontos">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Meus Pontos</h3>
        {favoriteStops.length === 0 ? (
          <div className="glass-card flex items-start gap-3 rounded-[1.25rem] p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
              <MapPin className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">Nenhum ponto salvo</p>
              <p className="mt-0.5 text-xs leading-relaxed text-foreground/75">
                Toque em uma parada na lista de uma linha e favorite o ponto para abrir todas as chegadas em 1 toque.
              </p>
            </div>
          </div>
        ) : (
          <ul className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
            {favoriteStops.map((stop, index) => (
              <li key={stop.stopId} className="flex items-center gap-1 pr-1.5">
                <button
                  type="button"
                  disabled={!onOpenStopBoard}
                  onClick={() => onOpenStopBoard?.(stop)}
                  className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] disabled:cursor-default dark:hover:bg-white/[0.05] dark:active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cta/20 text-foreground">
                    <MapPin className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{stop.name}</span>
                    <SavedStopSubtitle stop={stop} live={index < LIVE_SAVED_STOPS} />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveFavoriteStop(stop)}
                  aria-label={`Remover ${stop.name} de Meus Pontos`}
                  title="Remover de Meus Pontos"
                  className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/70 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-5" aria-label="Favoritos">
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
                    onClick={() => handleRemoveFavorite(item)}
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

      {onOpenNearby && (
        <section className="mt-5" aria-label="Perto de você">
          <h3 className="mb-2 text-xs font-semibold text-foreground/75">Perto de você</h3>
          <button
            type="button"
            onClick={onOpenNearby}
            className="glass-card glass-interactive flex min-h-12 w-full items-center gap-3 rounded-[1.25rem] px-3.5 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
              <BusFront className="h-4 w-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">Abrir paradas perto de mim</span>
              <span className="block text-xs text-foreground/75">
                Veja pontos de ônibus e estações a poucos minutos a pé
              </span>
            </span>
          </button>
        </section>
      )}
    </div>
  );
}
