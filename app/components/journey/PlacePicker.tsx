"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bus, Loader2, LocateFixed, MapPin, TrainFront, X } from "lucide-react";
import { useGeolocation } from "@/lib/hooks/useGeolocation";
import { HERE_REQUEST, placeHere } from "@/lib/navigation/here";
import {
  CURRENT_LOCATION,
  getPlaces,
  placeKindLabel,
  type Place,
} from "@/lib/transport/journeys";
import { usePageVisible } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import PlaceHint from "../PlaceHint";

function PlaceKindIcon({ kind }: { kind?: Place["kind"] }) {
  if (kind === "metro") {
    return (
      <TrainFront
        className="mt-0.5 h-4 w-4 shrink-0 text-foreground"
        aria-hidden
      />
    );
  }
  if (kind === "bus" || kind === "terminal") {
    return (
      <Bus className="mt-0.5 h-4 w-4 shrink-0 text-foreground" aria-hidden />
    );
  }
  return (
    <MapPin
      className="mt-0.5 h-4 w-4 shrink-0 text-foreground/75"
      aria-hidden
    />
  );
}

export interface PlacePickerProps {
  id: string;
  label: string;
  mapButtonLabel: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  onMap: () => void;
  addressesEnabled: boolean;
  showCurrentLocation?: boolean;
}

export default function PlacePicker({
  id,
  label,
  mapButtonLabel,
  value,
  onChange,
  onMap,
  addressesEnabled,
  showCurrentLocation = false,
}: PlacePickerProps) {
  // Always start empty so swapping origin/destination never falls back to stale text.
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const fieldRef = useRef<HTMLDivElement>(null);
  const visible = usePageVisible();

  const choose = (place: Place) => {
    onChange(place);
    setText("");
    setOpen(false);
    setHighlight(0);
    // The virtual keyboard would stay over the rest of the form.
    if (window.matchMedia("(pointer: coarse)").matches) {
      fieldRef.current?.querySelector("input")?.blur();
    }
  };

  const geo = useGeolocation({
    maximumAge: HERE_REQUEST.maximumAge,
    onSuccess: (coords) => choose(placeHere(coords)),
  });

  useEffect(() => {
    const closeOnPointerOutside = (event: PointerEvent) => {
      if (!fieldRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnPointerOutside);
    return () =>
      document.removeEventListener("pointerdown", closeOnPointerOutside);
  }, []);

  const inputText = value?.name ?? text;
  const trimmedInput = inputText.trim();

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(trimmedInput), 500);
    return () => window.clearTimeout(timer);
  }, [trimmedInput]);

  const query = useQuery({
    queryKey: ["journey", "places", search],
    queryFn: ({ signal }) => getPlaces(search, signal),
    enabled:
      open &&
      !value &&
      visible &&
      search.length >= 2 &&
      search.length <= 100 &&
      search === trimmedInput,
    staleTime: 300_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const matching = search === trimmedInput;
  const places = matching ? query.data?.places || [] : [];
  const addressStatus = matching ? query.data?.addressSearch?.status : undefined;
  const addressesDown = addressStatus === "limited" || addressStatus === "unavailable";
  const dropdownOpen = open && !value && trimmedInput.length >= 2;
  const hasOptions = dropdownOpen && places.length > 0;
  const activeIndex = hasOptions ? Math.min(highlight, places.length - 1) : -1;
  const isCurrentLocation = value?.name === CURRENT_LOCATION;

  // With the keyboard open, little is left below the field: it goes up so that the suggestions fit.
  useEffect(() => {
    if (dropdownOpen && window.matchMedia("(pointer: coarse) and (max-width: 767px)").matches) {
      fieldRef.current?.scrollIntoView({ block: "start" });
    }
  }, [dropdownOpen]);

  const handleFieldBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextFocus = event.relatedTarget as Node | null;
    if (!nextFocus || !fieldRef.current?.contains(nextFocus)) {
      setOpen(false);
    }
  };

  return (
    <div
      ref={fieldRef}
      onBlur={handleFieldBlur}
      className={cn("relative scroll-mt-3", dropdownOpen ? "z-30" : "z-0")}
    >
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-semibold text-foreground/85"
      >
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_9rem]">
        <input
          id={id}
          autoComplete="off"
          maxLength={100}
          value={inputText}
          placeholder={
            addressesEnabled
              ? "Endereço, parada ou estação"
              : "Parada ou estação"
          }
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={dropdownOpen}
          aria-controls={hasOptions ? `${id}-results` : undefined}
          aria-activedescendant={
            activeIndex >= 0 ? `${id}-${activeIndex}` : undefined
          }
          onFocus={() => setOpen(true)}
          // A chosen place is not text to edit: typing over it starts another search.
          onClick={(e) => value && e.currentTarget.select()}
          onChange={(e) => {
            geo.cancel();
            geo.clearError();
            setText(e.target.value);
            onChange(null);
            setOpen(true);
            setHighlight(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && dropdownOpen) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              return;
            }
            if (e.key === "ArrowDown" && hasOptions) {
              e.preventDefault();
              setHighlight((i) => Math.min(i + 1, places.length - 1));
              return;
            }
            if (e.key === "ArrowUp" && hasOptions) {
              e.preventDefault();
              setHighlight((i) => Math.max(0, i - 1));
              return;
            }
            if (e.key === "Home" && hasOptions) {
              e.preventDefault();
              setHighlight(0);
              return;
            }
            if (e.key === "End" && hasOptions) {
              e.preventDefault();
              setHighlight(places.length - 1);
              return;
            }
            if (e.key === "Enter" && activeIndex >= 0 && places[activeIndex]) {
              e.preventDefault();
              choose(places[activeIndex]);
            }
          }}
          className="min-h-11 w-full rounded-xl border border-foreground/20 bg-background/55 pl-2.5 pr-10 text-base font-medium text-foreground placeholder:font-normal placeholder:text-foreground/65 focus:border-foreground/65 focus:bg-background/85 focus:ring-2 focus:ring-foreground/15 focus:outline-none sm:pl-3"
        />
          {inputText && (
            <button
              type="button"
              onClick={() => {
                geo.cancel();
                geo.clearError();
                setText("");
                onChange(null);
                fieldRef.current?.querySelector("input")?.focus();
              }}
              aria-label={`Limpar: ${label}`}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-xl text-foreground/75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            geo.cancel();
            geo.clearError();
            setText("");
            setOpen(false);
            onMap();
          }}
          aria-label={mapButtonLabel}
          className="glass-pill glass-interactive touch-target inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <MapPin className="h-4 w-4 shrink-0" aria-hidden />
          <span>Mapa</span>
        </button>
      </div>

      {showCurrentLocation && (
        <div className={cn("mt-2", isCurrentLocation && "max-md:hidden")}>
          <button
            type="button"
            onClick={() => geo.locate()}
            disabled={geo.isLocating}
            className={cn(
              "glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              isCurrentLocation
                ? "bg-primary text-primary-foreground shadow-sm"
                : "glass-pill text-foreground",
            )}
          >
            {geo.isLocating ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            ) : (
              <LocateFixed className="h-3.5 w-3.5 shrink-0" aria-hidden />
            )}
            <span>
              {geo.isLocating ? "Localizando…" : "Usar minha localização"}
            </span>
          </button>
          {geo.error && !value && (
            <p
              role="alert"
              className="mt-1.5 rounded-xl border border-amber-700/25 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium leading-relaxed text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/15 dark:text-amber-200"
            >
              {geo.error}
            </p>
          )}
        </div>
      )}

      {dropdownOpen && (
        <div className="glass-card-elevated scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent absolute left-0 right-0 z-30 mt-2 max-h-60 overflow-y-auto overscroll-contain rounded-[1.25rem] border-foreground/20 p-1.5 shadow-xl ring-1 ring-foreground/10 [@media(prefers-reduced-transparency:reduce)]:bg-popover">
          {hasOptions && (
            <ul
              id={`${id}-results`}
              role="listbox"
              aria-label={`Sugestões para ${label}`}
            >
              {places.map((place, index) => {
                const selected = index === activeIndex;
                return (
                  <li
                    key={
                      place.id ?? `${place.name}:${place.lat}:${place.lng}:${index}`
                    }
                    id={`${id}-${index}`}
                    role="option"
                    aria-selected={selected}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setHighlight(index)}
                    onClick={() => choose(place)}
                    className={cn(
                      "glass-interactive flex min-h-12 w-full cursor-pointer items-start gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-foreground transition-colors",
                      selected && "bg-foreground/12 ring-1 ring-foreground/20",
                    )}
                  >
                    <PlaceKindIcon kind={place.kind} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium leading-snug">
                        {place.name}
                      </span>
                      <span className="mt-0.5 block text-xs text-foreground/75">
                        <PlaceHint label={placeKindLabel(place)} />
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {(query.isFetching || !matching) && (
            <div
              role="status"
              aria-label="Buscando lugares"
              className="space-y-1.5 p-1.5"
            >
              <span className="sr-only">Buscando…</span>
              {[0, 1, 2].map((item) => (
                <div
                  key={item}
                  className="space-y-1.5 rounded-xl px-2 py-2"
                  aria-hidden="true"
                >
                  <div className="skeleton-shimmer h-4 w-3/4 rounded-md" />
                  <div className="skeleton-shimmer h-3 w-1/3 rounded-md" />
                </div>
              ))}
            </div>
          )}

          {matching && !query.isFetching && (!places.length || addressesDown) && (
            <p
              role={query.error ? "alert" : "status"}
              className="px-3 py-2.5 text-sm leading-relaxed text-foreground/80"
            >
              {query.error
                ? "Busca indisponível agora. Toque em Mapa para marcar o ponto."
                : addressesDown
                  ? "Endereços indisponíveis agora. Busque uma parada ou toque em Mapa."
                  : "Não achou? Toque em Mapa para marcar o ponto."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
