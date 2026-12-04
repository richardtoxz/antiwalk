"use client";

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownUp,
  ArrowLeft,
  Bus,
  ChevronDown,
  ChevronRight,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  TrainFront,
} from 'lucide-react';
import {
  getJourneys,
  getLocationServices,
  getPlaces,
  localTime,
  placeKindLabel,
  type JourneyOption,
  type Place,
} from '@/lib/transport/journeys';
import { getErrorMessage } from '@/lib/transport/hooks';
import { usePageVisible, useVisibleClock } from '@/lib/transport/visibility';
import { cn } from '@/lib/utils';
import { useConnection } from './ConnectionBanner';
import TurnstileWidget, { TURNSTILE_ENABLED } from './TurnstileWidget';

const WALK_OPTIONS = [
  { value: 400, label: 'Pouco', hint: 'até 400 m' },
  { value: 800, label: 'Normal', hint: 'até 800 m' },
  { value: 1500, label: 'Mais opções', hint: 'até 1,5 km' },
] as const;

const SORT_OPTIONS = [
  ['duration', 'Mais rápida'],
  ['walking', 'Menos caminhada'],
  ['transfers', 'Menos trocas'],
] as const;

const CARD_SURFACE =
  'glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card';

type SortMode = (typeof SORT_OPTIONS)[number][0];

function PlaceKindIcon({ kind }: { kind?: Place['kind'] }) {
  if (kind === 'metro') {
    return <TrainFront className="mt-0.5 h-4 w-4 shrink-0 text-foreground" aria-hidden />;
  }
  if (kind === 'bus' || kind === 'terminal') {
    return <Bus className="mt-0.5 h-4 w-4 shrink-0 text-foreground" aria-hidden />;
  }
  return <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-foreground/75" aria-hidden />;
}

function PlacePicker({
  id,
  label,
  value,
  onChange,
  onMap,
  addressesEnabled,
  showCurrentLocation = false,
}: {
  id: string;
  label: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  onMap: () => void;
  addressesEnabled: boolean;
  showCurrentLocation?: boolean;
}) {
  const [text, setText] = useState(value?.name || '');
  const [search, setSearch] = useState(text);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const geoRequestRef = useRef(0);
  const visible = usePageVisible();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!field.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const inputText = value?.name ?? text;
  const trimmedInput = inputText.trim();

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(trimmedInput), 500);
    return () => window.clearTimeout(timer);
  }, [trimmedInput]);

  const query = useQuery({
    queryKey: ['journey', 'places', search],
    queryFn: ({ signal }) => getPlaces(search, signal),
    enabled:
      open &&
      !value &&
      visible &&
      search.length >= 2 &&
      search.length <= 100 &&
      search === trimmedInput,
    staleTime: 300000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const matching = search === trimmedInput;
  const places = matching ? query.data?.places || [] : [];
  const addressStatus = matching ? query.data?.addressSearch?.status : undefined;
  const listboxOpen = open && !value && trimmedInput.length >= 2;
  const isCurrentLocation = value?.name === 'Minha localização';

  const choose = (place: Place) => {
    onChange(place);
    setText('');
    setOpen(false);
    setHighlight(0);
  };

  const useCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationError('A localização não está disponível neste navegador. Busque um ponto ou toque em Mapa.');
      return;
    }
    const requestId = ++geoRequestRef.current;
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (result) => {
        if (!mountedRef.current || geoRequestRef.current !== requestId) return;
        setLocating(false);
        setLocationError(null);
        choose({
          name: 'Minha localização',
          lat: result.coords.latitude,
          lng: result.coords.longitude,
        });
      },
      (error) => {
        if (!mountedRef.current || geoRequestRef.current !== requestId) return;
        setLocating(false);
        if (error.code === error.PERMISSION_DENIED) {
          setLocationError('Permissão de localização bloqueada. Libere o acesso no navegador ou toque em Mapa.');
        } else {
          setLocationError('Não foi possível obter sua localização agora. Tente novamente ou toque em Mapa.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  return (
    <div ref={field} className={cn('relative', listboxOpen ? 'z-30' : 'z-0')}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-semibold text-foreground/85">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          autoComplete="off"
          maxLength={100}
          value={inputText}
          placeholder={addressesEnabled ? 'Endereço, parada ou estação' : 'Parada ou estação'}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listboxOpen}
          aria-controls={`${id}-results`}
          aria-activedescendant={listboxOpen && places[highlight] ? `${id}-${highlight}` : undefined}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            geoRequestRef.current += 1;
            setLocating(false);
            setLocationError(null);
            setText(e.target.value);
            onChange(null);
            setOpen(true);
            setHighlight(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && listboxOpen) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              return;
            }
            if (e.key === 'ArrowDown' && listboxOpen) {
              e.preventDefault();
              setHighlight((i) => Math.max(0, Math.min(i + 1, places.length - 1)));
              return;
            }
            if (e.key === 'ArrowUp' && listboxOpen) {
              e.preventDefault();
              setHighlight((i) => Math.max(0, i - 1));
              return;
            }
            if (e.key === 'Enter' && listboxOpen && places[highlight]) {
              e.preventDefault();
              choose(places[highlight]);
            }
          }}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-foreground/20 bg-background/55 px-2.5 text-base font-medium text-foreground placeholder:font-normal placeholder:text-foreground/65 focus:border-foreground/65 focus:bg-background/85 focus:ring-2 focus:ring-foreground/15 focus:outline-none sm:px-3"
        />
        <button
          type="button"
          onClick={() => {
            geoRequestRef.current += 1;
            setLocating(false);
            setLocationError(null);
            setOpen(false);
            onMap();
          }}
          aria-label={`Escolher ${id === 'journey-origin' ? 'origem' : 'destino'} no mapa`}
          className="glass-pill glass-interactive touch-target inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <MapPin className="h-4 w-4 shrink-0" aria-hidden />
          <span>Mapa</span>
        </button>
      </div>

      {showCurrentLocation && (
        <div className="mt-2">
          <button
            type="button"
            onClick={useCurrentLocation}
            disabled={locating}
            className={cn(
              'glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              isCurrentLocation
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'glass-pill text-foreground',
            )}
          >
            {locating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <LocateFixed className="h-3.5 w-3.5 shrink-0" aria-hidden />
            )}
            <span>{locating ? 'Localizando…' : 'Usar minha localização'}</span>
          </button>
          {locationError && !value && (
            <p
              role="status"
              className="mt-1.5 rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium leading-relaxed text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200"
            >
              {locationError}
            </p>
          )}
        </div>
      )}

      {listboxOpen && (
        <ul
          id={`${id}-results`}
          role="listbox"
          className="glass-card-elevated scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent absolute left-0 right-0 z-30 mt-2 max-h-60 overflow-y-auto overscroll-contain rounded-[1.25rem] border-foreground/20 p-1.5 shadow-xl ring-1 ring-foreground/10 [@media(prefers-reduced-transparency:reduce)]:bg-popover"
        >
          {places.map((p, i) => (
            <li
              key={p.id ?? `${p.name}:${p.lat}:${p.lng}:${i}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === highlight}
            >
              <button
                type="button"
                onClick={() => choose(p)}
                className={cn(
                  'glass-interactive flex min-h-12 w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-foreground transition-colors',
                  i === highlight && 'bg-foreground/12 ring-1 ring-foreground/20',
                )}
              >
                <PlaceKindIcon kind={p.kind} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-medium leading-snug">{p.name}</span>
                  <span className="mt-0.5 block text-xs text-foreground/75">{placeKindLabel(p)}</span>
                </span>
              </button>
            </li>
          ))}
          {(query.isFetching || !matching) && (
            <li role="status" aria-label="Buscando lugares" className="space-y-1.5 p-1.5">
              <span className="sr-only">Buscando…</span>
              {[0, 1, 2].map((item) => (
                <div key={item} className="space-y-1.5 rounded-xl px-2 py-2" aria-hidden="true">
                  <div className="skeleton-shimmer h-4 w-3/4 rounded-md" />
                  <div className="skeleton-shimmer h-3 w-1/3 rounded-md" />
                </div>
              ))}
            </li>
          )}
          {matching && !query.isFetching && !places.length && (
            <li className="px-3 py-2.5 text-sm leading-relaxed text-foreground/80">
              {query.error
                ? 'Busca indisponível agora. Toque em Mapa para marcar o ponto.'
                : 'Não achou? Toque em Mapa para marcar o ponto.'}
            </li>
          )}
        </ul>
      )}

      {open && (addressStatus === 'limited' || addressStatus === 'unavailable') && (
        <p role="status" className="mt-1.5 text-xs leading-relaxed text-foreground/80">
          Endereços indisponíveis nesta consulta. Busque uma parada ou toque em Mapa.
        </p>
      )}
    </div>
  );
}

export default function JourneyPanel({
  origin,
  destination,
  autoPlanKey = 0,
  onOrigin,
  onDestination,
  onPick,
  onClose,
  onSelect,
}: {
  origin: Place | null;
  destination: Place | null;
  autoPlanKey?: number;
  onOrigin: (p: Place | null) => void;
  onDestination: (p: Place | null) => void;
  onPick: (field: 'origin' | 'destination') => void;
  onClose: () => void;
  onSelect: (option: JourneyOption) => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const [maxWalk, setMaxWalk] = useState(800);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [autoLocateStatus, setAutoLocateStatus] = useState<'idle' | 'locating' | 'failed'>('idle');
  const [autoLocateError, setAutoLocateError] = useState<string | null>(null);
  const [request, setRequest] = useState<{
    origin: Place;
    destination: Place;
    walk: number;
    sequence: number;
    turnstileToken?: string;
  } | null>(null);
  const [sort, setSort] = useState<SortMode>('duration');

  const handledAutoKeyRef = useRef(0);
  const geoRequestIdRef = useRef(0);
  const pendingTurnstilePlanRef = useRef(false);
  const originRef = useRef(origin);
  const maxWalkRef = useRef(maxWalk);
  const turnstileTokenRef = useRef(turnstileToken);
  useEffect(() => {
    originRef.current = origin;
  }, [origin]);
  useEffect(() => {
    maxWalkRef.current = maxWalk;
  }, [maxWalk]);
  useEffect(() => {
    turnstileTokenRef.current = turnstileToken;
  }, [turnstileToken]);

  const handleOriginChange = (place: Place | null) => {
    if (place) {
      geoRequestIdRef.current++;
      setAutoLocateStatus('idle');
      setAutoLocateError(null);
    }
    onOrigin(place);
  };

  useEffect(() => {
    if (!autoPlanKey || handledAutoKeyRef.current === autoPlanKey || !destination) return;

    if (origin) {
      if (TURNSTILE_ENABLED && !turnstileToken) return;
      handledAutoKeyRef.current = autoPlanKey;
      pendingTurnstilePlanRef.current = false;
      const frame = requestAnimationFrame(() => {
        setAutoLocateStatus('idle');
        setAutoLocateError(null);
        setRequest({
          origin,
          destination,
          walk: maxWalk,
          sequence: autoPlanKey,
          turnstileToken: turnstileToken || undefined,
        });
      });
      return () => cancelAnimationFrame(frame);
    }

    handledAutoKeyRef.current = autoPlanKey;

    if (!('geolocation' in navigator)) {
      const frame = requestAnimationFrame(() => {
        setAutoLocateStatus('failed');
        setAutoLocateError(
          'Não foi possível obter sua localização automaticamente. Digite de onde você sai ou marque no mapa.',
        );
      });
      return () => cancelAnimationFrame(frame);
    }

    const reqId = ++geoRequestIdRef.current;
    const frame = requestAnimationFrame(() => {
      setAutoLocateStatus('locating');
      setAutoLocateError(null);
    });

    navigator.geolocation.getCurrentPosition(
      (result) => {
        if (geoRequestIdRef.current !== reqId || originRef.current) return;
        const located: Place = {
          name: 'Minha localização',
          lat: result.coords.latitude,
          lng: result.coords.longitude,
        };
        setAutoLocateStatus('idle');
        onOrigin(located);
        if (!TURNSTILE_ENABLED || turnstileTokenRef.current) {
          setRequest({
            origin: located,
            destination,
            walk: maxWalkRef.current,
            sequence: autoPlanKey,
            turnstileToken: turnstileTokenRef.current || undefined,
          });
        } else {
          pendingTurnstilePlanRef.current = true;
        }
      },
      () => {
        if (geoRequestIdRef.current !== reqId || originRef.current) return;
        setAutoLocateStatus('failed');
        setAutoLocateError(
          'Não foi possível obter sua localização automaticamente. Digite de onde você sai ou marque no mapa.',
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );

    return () => cancelAnimationFrame(frame);
  }, [autoPlanKey, origin, destination, maxWalk, turnstileToken, onOrigin]);

  useEffect(() => {
    if (!pendingTurnstilePlanRef.current || !turnstileToken || !origin || !destination) return;
    pendingTurnstilePlanRef.current = false;
    const frame = requestAnimationFrame(() => {
      setRequest({
        origin,
        destination,
        walk: maxWalk,
        sequence: autoPlanKey,
        turnstileToken,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [turnstileToken, origin, destination, maxWalk, autoPlanKey]);

  const now = useVisibleClock();
  const visible = usePageVisible();

  const services = useQuery({
    queryKey: ['journey', 'location-services'],
    queryFn: ({ signal }) => getLocationServices(signal),
    enabled: visible,
    staleTime: 30000,
    retry: false,
  });

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLInputElement>('input')?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !dialog.current?.closest('.hidden')) {
        closeRef.current();
      }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
      previous?.focus();
    };
  }, []);

  const query = useQuery({
    queryKey: ['journey', 'options', request],
    queryFn: async ({ signal }) => {
      try {
        return await getJourneys(
          request!.origin,
          request!.destination,
          request!.walk,
          signal,
          request!.turnstileToken,
        );
      } finally {
        if (TURNSTILE_ENABLED) {
          setTurnstileToken('');
          setTurnstileResetKey((k) => k + 1);
        }
      }
    },
    enabled: Boolean(request) && visible,
    retry: false,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const rawOptions = query.data?.options || [];
  const fastestOptionId =
    rawOptions.length > 0
      ? [...rawOptions].sort(
          (a, b) => a.durationMinutes - b.durationMinutes || a.walkMeters - b.walkMeters,
        )[0]?.id
      : undefined;
  const options = [...rawOptions].sort((a, b) =>
    sort === 'walking'
      ? a.walkMeters - b.walkMeters
      : sort === 'transfers'
        ? a.transfers - b.transfers
        : a.durationMinutes - b.durationMinutes,
  );

  const current =
    request &&
    origin &&
    destination &&
    request.origin.lat === origin.lat &&
    request.origin.lng === origin.lng &&
    request.destination.lat === destination.lat &&
    request.destination.lng === destination.lng &&
    request.walk === maxWalk;

  const addressesEnabled = Boolean(services.data?.addresses);
  const disconnected = useConnection().status !== 'online';
  const transferLabel = (count: number) =>
    count === 0 ? 'Sem troca' : count === 1 ? '1 troca' : `${count} trocas`;
  const usesGeoapify =
    addressesEnabled ||
    options.some((option) => option.legs.some((leg) => leg.walkingRoute === 'geoapify'));

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-labelledby="journey-title"
      className="fixed inset-0 z-40 flex flex-col glass-panel-dense text-foreground md:inset-auto md:bottom-4 md:left-[96px] md:top-4 md:w-[360px] lg:w-[400px] md:rounded-[1.75rem]"
    >
      <header className="shrink-0 border-b border-foreground/12 safe-top">
        <div className="flex items-center gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Voltar"
            className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </button>
          <h2 id="journey-title" className="min-w-0 flex-1 truncate text-lg font-semibold tracking-[-0.02em]">
            Traçar rota
          </h2>
        </div>
      </header>

      <div className="scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div
          className={cn(
            CARD_SURFACE,
            'rounded-[1.25rem] p-3 transition-colors focus-within:border-foreground/35',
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
                value={origin}
                onChange={handleOriginChange}
                onMap={() => {
                  geoRequestIdRef.current++;
                  setAutoLocateStatus('idle');
                  setAutoLocateError(null);
                  onPick('origin');
                }}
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
                onClick={() => {
                  onOrigin(destination);
                  onDestination(origin);
                }}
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
                value={destination}
                onChange={onDestination}
                onMap={() => onPick('destination')}
                addressesEnabled={addressesEnabled}
              />
            </div>
          </div>
        </div>

        {autoLocateError && (
          <p role="status" className="mt-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
            {autoLocateError}
          </p>
        )}

        {disconnected && (
          <p role="status" className={cn(CARD_SURFACE, 'mt-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground')}>
            O cálculo de rotas depende do servidor, que está sem conexão agora. Você ainda pode marcar origem e destino no mapa; as opções aparecem quando a conexão voltar.
          </p>
        )}
        {services.data?.addresses === false && (
          <p className="mt-2.5 text-xs leading-relaxed text-foreground/80">
            A busca de endereços está indisponível. Paradas, estações e a escolha no mapa continuam funcionando.
          </p>
        )}

        <fieldset className="mt-4">
          <legend className="text-xs font-semibold text-foreground/85">Caminhada máxima por trecho</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {WALK_OPTIONS.map((option) => {
              const selected = maxWalk === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setMaxWalk(option.value)}
                  className={cn(
                    'glass-interactive flex min-h-12 flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center leading-tight transition-colors sm:px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    selected
                      ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                      : cn(CARD_SURFACE, 'rounded-xl text-foreground hover:bg-card/85'),
                  )}
                >
                  <span className="text-[13px] font-semibold sm:text-sm">{option.label}</span>
                  <span
                    className={cn(
                      'mt-0.5 text-[11px] tabular-nums sm:text-xs',
                      selected ? 'text-primary-foreground/85' : 'text-foreground/75',
                    )}
                  >
                    {option.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <TurnstileWidget action="journeys" onToken={setTurnstileToken} resetKey={turnstileResetKey} />
        {TURNSTILE_ENABLED && !turnstileToken && (
          <p className="mt-2 text-xs text-foreground/80">Verificando segurança…</p>
        )}

        <button
          type="button"
          disabled={!origin || !destination || query.isFetching || autoLocateStatus === 'locating' || (TURNSTILE_ENABLED && !turnstileToken)}
          onClick={() =>
            origin &&
            destination &&
            setRequest({
              origin,
              destination,
              walk: maxWalk,
              sequence: Date.now(),
              turnstileToken: turnstileToken || undefined,
            })
          }
          className="glass-interactive mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-base font-semibold text-primary-foreground shadow-sm disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {(query.isFetching || autoLocateStatus === 'locating') && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          <span>
            {autoLocateStatus === 'locating'
              ? 'Localizando sua origem…'
              : query.isFetching
                ? 'Buscando rotas…'
                : 'Mostrar melhores rotas'}
          </span>
        </button>

        {(!origin || !destination) && autoLocateStatus !== 'locating' && (
          <p className="mt-2 text-xs leading-relaxed text-foreground/80">
            Escolha a origem e o destino para comparar as melhores rotas.
          </p>
        )}

        {(query.isFetching || autoLocateStatus === 'locating') && (
          <div role="status" aria-label="Buscando melhores rotas" className="mt-4 space-y-3">
            <span className="sr-only">
              {autoLocateStatus === 'locating' ? 'Localizando sua origem…' : 'Buscando rotas…'}
            </span>
            {[0, 1].map((idx) => (
              <div key={idx} className={cn(CARD_SURFACE, 'space-y-3 rounded-[1.25rem] p-4')} aria-hidden="true">
                <div className="flex items-center justify-between gap-2">
                  <div className="skeleton-shimmer h-6 w-24 rounded-lg" />
                  <div className="skeleton-shimmer h-5 w-20 rounded-full" />
                </div>
                <div className="flex items-center gap-2">
                  <div className="skeleton-shimmer h-6 w-14 rounded-full" />
                  <div className="skeleton-shimmer h-6 w-16 rounded-full" />
                  <div className="skeleton-shimmer h-6 w-12 rounded-full" />
                </div>
                <div className="skeleton-shimmer h-3.5 w-3/4 rounded-md" />
                <div className="skeleton-shimmer h-11 w-full rounded-xl" />
              </div>
            ))}
          </div>
        )}

        {!query.isFetching && autoLocateStatus !== 'locating' && query.error && (
          <div
            role="status"
            className="glass-card mt-4 rounded-[1.25rem] border border-amber-700/30 bg-card/75 p-3.5 text-sm shadow-sm dark:border-amber-300/30 [@media(prefers-reduced-transparency:reduce)]:bg-card"
          >
            <p className="font-semibold text-amber-950 dark:text-amber-200">
              {getErrorMessage(query.error)}
            </p>
            <p className="mt-1 text-xs text-foreground/80">
              Confira os pontos escolhidos ou tente buscar novamente.
            </p>
          </div>
        )}

        {!query.isFetching && current && query.data && (
          <div aria-live="polite" className="mt-4">
            {now - Date.parse(query.data.calculatedAt) > 60000 && (
              <p className={cn(CARD_SURFACE, 'mb-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground')}>
                Estas opções foram calculadas às {localTime(query.data.calculatedAt)}. Busque novamente antes de sair.
              </p>
            )}
            {query.data.coverage.state !== 'ready' && (
              <p className={cn(CARD_SURFACE, 'mb-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground')}>
                A cobertura de ônibus ainda está sendo preparada ({query.data.coverage.indexed} de{' '}
                {query.data.coverage.total} linhas). Podem existir outras opções; consulte novamente em instantes.
              </p>
            )}
            {!options.length && (
              <div className={cn(CARD_SURFACE, 'rounded-[1.25rem] p-4 text-sm leading-relaxed text-foreground')}>
                Nenhuma opção encontrada com esse limite de caminhada. Tente aumentar a caminhada máxima acima ou escolher outra parada.
              </div>
            )}

            {options.length > 0 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Ordenar opções">
                {SORT_OPTIONS.map(([value, label]) => {
                  const active = sort === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSort(value)}
                      className={cn(
                        'glass-interactive min-h-11 rounded-full px-3.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                        active
                          ? 'border border-primary bg-primary text-primary-foreground shadow-sm'
                          : 'glass-pill text-foreground/90 hover:text-foreground',
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            <ol className="mt-3 space-y-3">
              {options.map((option) => {
                const isFastest = option.id === fastestOptionId;
                return (
                  <li key={option.id} className={cn(CARD_SURFACE, 'rounded-[1.25rem] p-4')}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-2xl font-bold tracking-[-0.02em] tabular-nums">
                          {option.durationMinutes} min
                        </span>
                        <span className="text-sm font-medium tabular-nums text-foreground/80">
                          Chega às {localTime(option.arrivalAt)}
                        </span>
                      </div>
                      {isFastest && (
                        <span className="inline-flex shrink-0 items-center rounded-full bg-cta px-2.5 py-1 text-xs font-bold text-cta-foreground">
                          Mais rápida
                        </span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Trechos da rota">
                      {option.legs.map((leg, i) => (
                        <span key={i} className="inline-flex items-center gap-1.5">
                          {i > 0 && (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-foreground/60" aria-hidden />
                          )}
                          {leg.mode === 'walk' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-foreground/15 bg-background/70 px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
                              <Footprints className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              {leg.distanceMeters != null ? `${leg.distanceMeters} m` : 'A pé'}
                            </span>
                          ) : leg.mode === 'metro' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">
                              <TrainFront className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              Metrô
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-foreground/25 bg-background/75 px-2.5 py-1 text-xs font-bold tabular-nums text-foreground">
                              <Bus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              {leg.line}
                            </span>
                          )}
                        </span>
                      ))}
                    </div>

                    <p className="mt-2.5 text-xs font-medium leading-relaxed tabular-nums text-foreground/80">
                      {transferLabel(option.transfers)} · {option.walkMeters} m a pé
                      {option.baseFare !== null
                        ? ` · Tarifa estimada R$ ${option.baseFare.toFixed(2).replace('.', ',')}`
                        : ''}
                    </p>

                    {option.tightConnection && (
                      <p className="mt-2 inline-flex rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200">
                        Conexão apertada: um atraso pode comprometer a troca.
                      </p>
                    )}

                    <details className="group mt-3">
                      <summary className="glass-interactive flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-foreground/12 bg-background/45 px-3 py-2 text-sm font-semibold text-foreground hover:bg-background/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                        <span>Ver passo a passo</span>
                        <ChevronDown
                          className="h-4 w-4 shrink-0 text-foreground/75 transition-transform duration-150 group-open:rotate-180"
                          aria-hidden
                        />
                      </summary>

                      <ol className="mt-2.5 space-y-3 pb-1">
                        {option.legs.map((leg, i) => {
                          const hasNext = i < option.legs.length - 1;
                          return (
                            <li key={i} className="flex gap-2.5 text-sm">
                              <div className="flex flex-col items-center" aria-hidden="true">
                                <span
                                  className={cn(
                                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
                                    leg.mode === 'walk'
                                      ? 'border border-foreground/15 bg-background/75 text-foreground/85'
                                      : leg.mode === 'metro'
                                        ? 'bg-primary text-primary-foreground'
                                        : 'border border-foreground/25 bg-background/75 text-foreground',
                                  )}
                                >
                                  {leg.mode === 'walk' ? (
                                    <Footprints className="h-3.5 w-3.5" />
                                  ) : leg.mode === 'metro' ? (
                                    <TrainFront className="h-3.5 w-3.5" />
                                  ) : (
                                    <Bus className="h-3.5 w-3.5" />
                                  )}
                                </span>
                                {hasNext && <span className="mt-1 w-px flex-1 bg-foreground/20" />}
                              </div>

                              <div className="min-w-0 flex-1 pb-1">
                                {leg.mode === 'walk' ? (
                                  <>
                                    <p className="break-words font-medium">
                                      {leg.distanceMeters != null
                                        ? `Caminhar cerca de ${leg.distanceMeters} m`
                                        : 'Caminhar até o próximo ponto'}
                                    </p>
                                    <p className="mt-0.5 break-words text-xs text-foreground/80">
                                      De {leg.from.name} até {leg.to.name}
                                    </p>
                                    <p className="mt-0.5 text-xs text-foreground/80">
                                      {leg.walkingRoute === 'geoapify'
                                        ? 'Caminho pelas ruas, tempo estimado'
                                        : 'Caminhada aproximada, confira os acessos'}
                                    </p>
                                    {Boolean(leg.steps?.length) && (
                                      <details className="group/walk mt-1.5">
                                        <summary className="glass-interactive flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-foreground/12 bg-background/45 px-2.5 text-xs font-semibold text-foreground hover:bg-background/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                                          <span>Orientações a pé</span>
                                          <ChevronDown
                                            className="h-3.5 w-3.5 shrink-0 text-foreground/75 transition-transform duration-150 group-open/walk:rotate-180"
                                            aria-hidden
                                          />
                                        </summary>
                                        <ol className="mt-1.5 space-y-1.5 pl-2.5 text-xs leading-relaxed text-foreground/80">
                                          {leg.steps?.map((step, index) => (
                                            <li key={index} className="break-words">
                                              {step.instruction}
                                              {step.distanceMeters > 0 ? ` (${step.distanceMeters} m)` : ''}
                                            </li>
                                          ))}
                                        </ol>
                                      </details>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <p className="break-words font-medium">
                                      {leg.mode === 'metro' ? 'Metrô' : `Ônibus · Linha ${leg.line}`} às{' '}
                                      {localTime(leg.departureAt)}
                                    </p>
                                    <p className="mt-0.5 break-words text-xs text-foreground/80">
                                      Embarque: {leg.from.name}
                                    </p>
                                    <p className="mt-0.5 break-words text-xs text-foreground/80">
                                      Desembarque: {leg.to.name} ({localTime(leg.arrivalAt)})
                                    </p>
                                    <p className="mt-0.5 text-xs text-foreground/80">
                                      {leg.source === 'realtime'
                                        ? 'Previsão do metrô ao vivo'
                                        : leg.source === 'estimated'
                                          ? 'Horário estimado'
                                          : 'Horário programado'}
                                      {leg.headsign ? ` · sentido ${leg.headsign}` : ''}
                                    </p>
                                  </>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </details>

                    <button
                      type="button"
                      onClick={() => onSelect(option)}
                      className="glass-interactive mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-foreground/20 bg-background/75 px-4 text-sm font-semibold text-foreground hover:bg-background/95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <MapPin className="h-4 w-4 shrink-0" aria-hidden />
                      <span>Ver rota no mapa</span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {query.data.notices.length > 0 && (
              <div className="mt-3 space-y-1.5 text-xs leading-relaxed text-foreground/80">
                {query.data.notices.map((notice) => (
                  <p key={notice}>{notice}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {usesGeoapify && (
          <p className="mt-4 text-xs leading-relaxed text-foreground/75">
            Endereços e caminhos a pé:{' '}
            <a
              href="https://www.geoapify.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xs font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Geoapify
            </a>{' '}
            e{' '}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xs font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              OpenStreetMap
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
