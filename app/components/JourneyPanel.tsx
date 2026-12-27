"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useGeolocation } from "@/lib/hooks/useGeolocation";
import { recordRecentJourney } from "@/lib/navigation/recent-journeys";
import {
  getJourneys,
  getLocationServices,
  localTime,
  type JourneyOption,
  type JourneyResponse,
  type Place,
} from "@/lib/transport/journeys";
import { getErrorMessage } from "@/lib/transport/hooks";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import { useConnection } from "./ConnectionBanner";
import { TURNSTILE_ENABLED } from "./TurnstileWidget";
import JourneyForm from "./journey/JourneyForm";
import JourneyOptionCard from "./journey/JourneyOptionCard";
import {
  computeJourneyBadges,
  sortJourneyOptions,
  type JourneySortMode,
} from "./journey/journey-metrics";

const SORT_OPTIONS: readonly { value: JourneySortMode; label: string }[] = [
  { value: "recommended", label: "Recomendada" },
  { value: "fastest", label: "Mais rápida" },
  { value: "least-walk", label: "Menos a pé" },
  { value: "fewest-transfers", label: "Menos trocas" },
];

const CARD_SURFACE =
  "glass-card border-foreground/15 shadow-sm [@media(prefers-reduced-transparency:reduce)]:bg-card";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      element.getClientRects().length > 0 &&
      element.getAttribute("aria-hidden") !== "true",
  );
}

interface JourneyRequestVars {
  origin: Place;
  destination: Place;
  walk: number;
  departureAt?: string;
  turnstileToken?: string;
  signal: AbortSignal;
  sequence: number;
}

export interface JourneyPanelProps {
  origin: Place | null;
  destination: Place | null;
  autoPlanKey?: number;
  /** Controls modal visibility and focus lifecycle. Defaults to visible (and observes parent `.hidden` when omitted). */
  open?: boolean;
  onOrigin: (p: Place | null) => void;
  onDestination: (p: Place | null) => void;
  onPick: (field: "origin" | "destination") => void;
  onClose: () => void;
  onSelect: (option: JourneyOption) => void;
}

export default function JourneyPanel({
  origin,
  destination,
  autoPlanKey = 0,
  open,
  onOrigin,
  onDestination,
  onPick,
  onClose,
  onSelect,
}: JourneyPanelProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  const [domVisible, setDomVisible] = useState(true);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  // Support callers that keep JourneyPanel mounted inside a `.hidden` wrapper without passing `open`.
  useEffect(() => {
    if (open !== undefined) return;
    const node = dialogRef.current;
    const parent = node?.parentElement;
    if (!node || !parent || typeof MutationObserver === "undefined") return;

    const syncVisibility = () => {
      setDomVisible(!node.closest(".hidden"));
    };

    const observer = new MutationObserver(syncVisibility);
    observer.observe(parent, {
      attributes: true,
      attributeFilter: ["class", "hidden", "aria-hidden"],
    });
    const frame = window.requestAnimationFrame(syncVisibility);

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [open]);

  const isOpen = open ?? domVisible;

  const [maxWalk, setMaxWalk] = useState(800);
  const [departureAt, setDepartureAt] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [autoLocateError, setAutoLocateError] = useState<string | null>(null);
  const [lastSubmitted, setLastSubmitted] = useState<{
    origin: Place;
    destination: Place;
    walk: number;
    departureAt: string | null;
  } | null>(null);
  const [journeyData, setJourneyData] = useState<JourneyResponse | null>(null);
  const [journeyError, setJourneyError] = useState<unknown>(null);
  const [sort, setSort] = useState<JourneySortMode>("recommended");

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const handledAutoKeyRef = useRef(0);
  const pendingTurnstilePlanRef = useRef(false);
  const originRef = useRef(origin);
  const maxWalkRef = useRef(maxWalk);
  const departureAtRef = useRef(departureAt);
  const turnstileTokenRef = useRef(turnstileToken);

  useEffect(() => {
    originRef.current = origin;
  }, [origin]);

  useEffect(() => {
    maxWalkRef.current = maxWalk;
  }, [maxWalk]);

  useEffect(() => {
    departureAtRef.current = departureAt;
  }, [departureAt]);

  useEffect(() => {
    turnstileTokenRef.current = turnstileToken;
  }, [turnstileToken]);

  const {
    isLocating: autoLocating,
    locate: locateAutoOrigin,
    cancel: cancelAutoGeo,
    clearError: clearAutoGeoError,
  } = useGeolocation();

  // POST /journeys uses useMutation so BACKEND_BACK_EVENT query invalidations never replay consumed Turnstile tokens.
  const journeyMutation = useMutation({
    mutationFn: (vars: JourneyRequestVars) =>
      getJourneys(
        vars.origin,
        vars.destination,
        vars.walk,
        vars.signal,
        vars.turnstileToken,
        vars.departureAt,
      ),
    onSuccess: (data, vars) => {
      if (requestSeqRef.current !== vars.sequence) return;
      recordRecentJourney(vars.origin, vars.destination);
      setJourneyData(data);
      setJourneyError(null);
    },
    onError: (error, vars) => {
      if (requestSeqRef.current !== vars.sequence) return;
      if (isAbortError(error)) return;
      setJourneyError(error);
    },
    onSettled: (_data, _error, vars) => {
      if (abortRef.current?.signal === vars.signal) {
        abortRef.current = null;
      }
      if (TURNSTILE_ENABLED) {
        setTurnstileToken("");
        setTurnstileResetKey((k) => k + 1);
      }
    },
  });

  const mutateJourneysRef = useRef(journeyMutation.mutate);
  useEffect(() => {
    mutateJourneysRef.current = journeyMutation.mutate;
  }, [journeyMutation.mutate]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const submitJourneys = useCallback(
    (
      nextOrigin: Place,
      nextDestination: Place,
      walk: number,
      token?: string,
      nextDepartureAt?: string | null,
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const sequence = ++requestSeqRef.current;
      const normalizedDepartureAt = nextDepartureAt ?? null;

      setLastSubmitted({
        origin: nextOrigin,
        destination: nextDestination,
        walk,
        departureAt: normalizedDepartureAt,
      });
      setJourneyError(null);

      mutateJourneysRef.current({
        origin: nextOrigin,
        destination: nextDestination,
        walk,
        departureAt: normalizedDepartureAt ?? undefined,
        turnstileToken: token || undefined,
        signal: controller.signal,
        sequence,
      });
    },
    [],
  );

  const handleOriginChange = useCallback(
    (place: Place | null) => {
      cancelAutoGeo();
      clearAutoGeoError();
      setAutoLocateError(null);
      onOrigin(place);
    },
    [cancelAutoGeo, clearAutoGeoError, onOrigin],
  );

  const handleSwap = useCallback(() => {
    handleOriginChange(destination);
    onDestination(origin);
  }, [destination, handleOriginChange, onDestination, origin]);

  const handleTurnstileToken = useCallback((token: string) => {
    setTurnstileToken(token);
    if (token) {
      setTurnstileError(null);
    }
  }, []);

  const handleTurnstileError = useCallback((message: string) => {
    setTurnstileError(message);
  }, []);

  // Auto-plan when opened from SearchBar "Ir até..."
  useEffect(() => {
    if (!autoPlanKey || handledAutoKeyRef.current === autoPlanKey || !destination) {
      return;
    }

    if (origin) {
      if (TURNSTILE_ENABLED && !turnstileToken) return;
      const frame = window.requestAnimationFrame(() => {
        if (handledAutoKeyRef.current === autoPlanKey) return;
        handledAutoKeyRef.current = autoPlanKey;
        pendingTurnstilePlanRef.current = false;
        setAutoLocateError(null);
        submitJourneys(
          origin,
          destination,
          maxWalkRef.current,
          turnstileToken || undefined,
          departureAtRef.current,
        );
      });
      return () => window.cancelAnimationFrame(frame);
    }

    const frame = window.requestAnimationFrame(() => {
      if (handledAutoKeyRef.current === autoPlanKey) return;
      handledAutoKeyRef.current = autoPlanKey;
      setAutoLocateError(null);
      locateAutoOrigin({
        onSuccess: (coords) => {
          if (originRef.current) return;
          const located: Place = {
            name: "Minha localização",
            lat: coords.lat,
            lng: coords.lng,
          };
          onOrigin(located);
          if (!TURNSTILE_ENABLED || turnstileTokenRef.current) {
            submitJourneys(
              located,
              destination,
              maxWalkRef.current,
              turnstileTokenRef.current || undefined,
              departureAtRef.current,
            );
          } else {
            pendingTurnstilePlanRef.current = true;
          }
        },
        onError: () => {
          if (originRef.current) return;
          setAutoLocateError(
            "Não foi possível obter sua localização automaticamente. Digite de onde você sai ou marque no mapa.",
          );
        },
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [
    autoPlanKey,
    origin,
    destination,
    turnstileToken,
    onOrigin,
    locateAutoOrigin,
    submitJourneys,
  ]);

  useEffect(() => {
    if (
      !pendingTurnstilePlanRef.current ||
      !turnstileToken ||
      !origin ||
      !destination
    ) {
      return;
    }
    pendingTurnstilePlanRef.current = false;
    const frame = window.requestAnimationFrame(() => {
      submitJourneys(
        origin,
        destination,
        maxWalkRef.current,
        turnstileToken,
        departureAtRef.current,
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [turnstileToken, origin, destination, submitJourneys]);

  // Modal focus management, focus restoration, Escape close, and Tab focus-trap driven by `isOpen`.
  useEffect(() => {
    if (!isOpen) return;

    const dialog = dialogRef.current;
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const focusFrame = window.requestAnimationFrame(() => {
      if (!dialog) return;
      const firstInput = dialog.querySelector<HTMLInputElement>("input");
      if (firstInput) {
        firstInput.focus();
      } else {
        dialog.focus();
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!dialog) return;

      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeRef.current();
        return;
      }

      if (event.key === "Tab") {
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || !dialog.contains(active) || active === first) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || !dialog.contains(active) || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      const restoreTarget = previousFocusRef.current;
      if (restoreTarget && restoreTarget.isConnected) {
        restoreTarget.focus();
      }
      previousFocusRef.current = null;
    };
  }, [isOpen]);

  const now = useVisibleClock();
  const visible = usePageVisible();

  const services = useQuery({
    queryKey: ["journey", "location-services"],
    queryFn: ({ signal }) => getLocationServices(signal),
    enabled: visible && isOpen,
    staleTime: 30_000,
    retry: false,
  });

  const rawOptions = useMemo(
    () => journeyData?.options ?? [],
    [journeyData],
  );
  const badgesByOptionId = useMemo(
    () => computeJourneyBadges(rawOptions),
    [rawOptions],
  );
  const sortedOptions = useMemo(
    () => sortJourneyOptions(rawOptions, sort),
    [rawOptions, sort],
  );

  const isCurrentSubmission =
    lastSubmitted !== null &&
    origin !== null &&
    destination !== null &&
    lastSubmitted.origin.lat === origin.lat &&
    lastSubmitted.origin.lng === origin.lng &&
    lastSubmitted.destination.lat === destination.lat &&
    lastSubmitted.destination.lng === destination.lng &&
    lastSubmitted.walk === maxWalk &&
    lastSubmitted.departureAt === departureAt;

  const isLoading = journeyMutation.isPending || autoLocating;
  const addressesEnabled = Boolean(services.data?.addresses);
  const disconnected = useConnection().status !== "online";
  const usesGeoapify =
    addressesEnabled ||
    sortedOptions.some((option) =>
      option.legs.some((leg) => leg.walkingRoute === "geoapify"),
    );

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal={isOpen ? "true" : undefined}
      aria-hidden={!isOpen ? "true" : undefined}
      aria-labelledby="journey-title"
      tabIndex={-1}
      className={cn(
        "fixed inset-0 z-40 flex flex-col glass-panel-dense text-foreground focus:outline-none md:inset-auto md:bottom-4 md:left-[96px] md:top-4 md:w-[360px] lg:w-[400px] md:rounded-[1.75rem]",
        !isOpen && "hidden",
      )}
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
          <h2
            id="journey-title"
            className="min-w-0 flex-1 truncate text-lg font-semibold tracking-[-0.02em]"
          >
            Traçar rota
          </h2>
        </div>
      </header>

      <div className="scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <JourneyForm
          origin={origin}
          destination={destination}
          maxWalk={maxWalk}
          departureAt={departureAt}
          now={now}
          addressesEnabled={addressesEnabled}
          addressesExplicitlyDisabled={services.data?.addresses === false}
          disconnected={disconnected}
          autoLocating={autoLocating}
          autoLocateError={autoLocateError}
          isSubmitting={journeyMutation.isPending}
          turnstileToken={turnstileToken}
          turnstileResetKey={turnstileResetKey}
          turnstileError={turnstileError}
          onOriginChange={handleOriginChange}
          onDestinationChange={onDestination}
          onSwap={handleSwap}
          onPickOrigin={() => {
            cancelAutoGeo();
            clearAutoGeoError();
            setAutoLocateError(null);
            onPick("origin");
          }}
          onPickDestination={() => onPick("destination")}
          onMaxWalkChange={setMaxWalk}
          onDepartureAtChange={setDepartureAt}
          onTurnstileToken={handleTurnstileToken}
          onTurnstileError={handleTurnstileError}
          onSubmit={() => {
            if (origin && destination) {
              submitJourneys(
                origin,
                destination,
                maxWalk,
                turnstileToken || undefined,
                departureAt,
              );
            }
          }}
        />

        {isLoading && (
          <div
            role="status"
            aria-label="Buscando melhores rotas"
            className="mt-4 space-y-3"
          >
            <span className="sr-only">
              {autoLocating
                ? "Localizando sua origem…"
                : "Buscando rotas…"}
            </span>
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className={cn(CARD_SURFACE, "space-y-3 rounded-[1.25rem] p-4")}
                aria-hidden="true"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="skeleton-shimmer h-6 w-24 rounded-lg" />
                  <div className="skeleton-shimmer h-5 w-20 rounded-full" />
                </div>
                <div className="skeleton-shimmer h-2.5 w-full rounded-full" />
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

        {!isLoading && Boolean(journeyError) && (
          <div
            role="alert"
            className="glass-card mt-4 rounded-[1.25rem] border border-amber-700/30 bg-card/75 p-3.5 text-sm shadow-sm dark:border-amber-300/30 [@media(prefers-reduced-transparency:reduce)]:bg-card"
          >
            <p className="font-semibold text-amber-950 dark:text-amber-200">
              {getErrorMessage(journeyError)}
            </p>
            <p className="mt-1 text-xs text-foreground/80">
              Confira os pontos escolhidos ou tente buscar novamente.
            </p>
          </div>
        )}

        {!isLoading && isCurrentSubmission && journeyData && (
          <div aria-live="polite" className="mt-4">
            {now > 0 && now - Date.parse(journeyData.calculatedAt) > 60_000 && (
              <p
                className={cn(
                  CARD_SURFACE,
                  "mb-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground",
                )}
              >
                Estas opções foram calculadas às{" "}
                {localTime(journeyData.calculatedAt)}. Busque novamente antes de
                sair.
              </p>
            )}
            {journeyData.coverage.state !== "ready" && (
              <p
                className={cn(
                  CARD_SURFACE,
                  "mb-3 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground",
                )}
              >
                A cobertura de ônibus ainda está sendo preparada (
                {journeyData.coverage.indexed} de {journeyData.coverage.total}{" "}
                linhas). Podem existir outras opções; consulte novamente em
                instantes.
              </p>
            )}
            {sortedOptions.length === 0 && (
              <div
                className={cn(
                  CARD_SURFACE,
                  "rounded-[1.25rem] p-4 text-sm leading-relaxed text-foreground",
                )}
              >
                Nenhuma opção encontrada com esse limite de caminhada. Tente
                aumentar a caminhada máxima acima ou escolher outra parada.
              </div>
            )}

            {rawOptions.length >= 2 && (
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Ordenar opções"
              >
                {SORT_OPTIONS.map(({ value, label }) => {
                  const active = sort === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSort(value)}
                      className={cn(
                        "glass-interactive min-h-11 rounded-full px-3.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                        active
                          ? "border border-primary bg-primary text-primary-foreground shadow-sm"
                          : "glass-pill text-foreground/90 hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            <ol className="mt-3 space-y-3">
              {sortedOptions.map((option) => (
                <JourneyOptionCard
                  key={option.id}
                  option={option}
                  badges={badgesByOptionId[option.id] ?? []}
                  originName={lastSubmitted?.origin.name ?? origin?.name}
                  destinationName={
                    lastSubmitted?.destination.name ?? destination?.name
                  }
                  onSelect={onSelect}
                />
              ))}
            </ol>

            {journeyData.notices.length > 0 && (
              <div className="mt-3 space-y-1.5 text-xs leading-relaxed text-foreground/80">
                {journeyData.notices.map((notice, index) => (
                  <p key={`${index}:${notice}`}>{notice}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {usesGeoapify && (
          <p className="mt-4 text-xs leading-relaxed text-foreground/75">
            Endereços e caminhos a pé:{" "}
            <a
              href="https://www.geoapify.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xs font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Geoapify
            </a>{" "}
            e{" "}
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
