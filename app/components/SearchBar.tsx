"use client";

import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bus, MapPin, Route, Search, TrainFront, X } from "lucide-react";
import { lineSelection, stationSelection } from "@/lib/navigation/favorites";
import { recentsStore, rememberSearch } from "@/lib/navigation/selection-store";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import { getLineNames } from "@/lib/transport/bus";
import { getPlaces, placeKindLabel, type Place } from "@/lib/transport/journeys";
import { findLines, hasWord, indexLines, searchable, searchWords } from "@/lib/transport/line-search";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import type { MetroStationsResponse, SearchSelection } from "@/lib/transport/types";
import { cn } from "@/lib/utils";
import PlaceHint from "./PlaceHint";
import ThemeToggle from "./ThemeToggle";

const MAX_STATION_RESULTS = 4;
const MAX_LINE_RESULTS = 6;

type SearchOption =
  | { optionId: string; kind: "selection"; selection: SearchSelection }
  | { optionId: string; kind: "place"; place: Place };

function OptionRow({
  id,
  active,
  icon,
  title,
  subtitle,
  trailing,
  onTrailing,
  onSelect,
  onHover,
}: {
  id: string;
  active: boolean;
  icon: ReactNode;
  title: string;
  subtitle: ReactNode;
  trailing?: string;
  /** What the label at the end does, when it is not the same as the row. */
  onTrailing?: () => void;
  onSelect: () => void;
  onHover: () => void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      onMouseEnter={onHover}
      onMouseDown={(e) => {
        // Keep focus on the combobox input while allowing click selection.
        e.preventDefault();
      }}
      onClick={onSelect}
      className={cn(
        "glass-interactive flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5 text-left select-none",
        active && "bg-foreground/[0.09] ring-1 ring-foreground/20 dark:bg-white/[0.12] dark:ring-white/25",
      )}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">{title}</span>
        <span className="line-clamp-2 text-xs text-foreground/75">{subtitle}</span>
      </span>
      {trailing && (
        <span
          // The row opens the stop, and its board plans a route too: that is the way for a keyboard.
          aria-hidden={Boolean(onTrailing)}
          onClick={onTrailing && ((e) => {
            e.stopPropagation();
            onTrailing();
          })}
          className="glass-pill flex min-h-9 shrink-0 items-center px-2.5 text-xs font-semibold text-foreground"
        >
          {trailing}
        </span>
      )}
    </div>
  );
}

function SearchSkeleton({ rows, label }: { rows: number; label: string }) {
  return (
    <div className="space-y-1.5 py-1" role="status">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-12 items-center gap-3 rounded-xl px-2.5 py-1.5">
          <div className="skeleton-shimmer h-9 w-9 shrink-0 rounded-xl" aria-hidden />
          <div className="flex-1 space-y-1.5">
            <div className="skeleton-shimmer h-3.5 w-3/4 rounded-md" aria-hidden />
            <div className="skeleton-shimmer h-3 w-1/2 rounded-md" aria-hidden />
          </div>
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

interface IndexedSelection {
  selection: SearchSelection;
  text: string;
}

interface SearchBarProps {
  lines: string[];
  stations?: MetroStationsResponse;
  isLoading?: boolean;
  onSelectResult: (result: SearchSelection) => void;
  onGoTo?: (place: Place) => void;
  onOpenStop?: (stop: FavoriteStop) => void;
  onOpenPlanner: () => void;
}

export default function SearchBar({
  lines,
  stations,
  isLoading = false,
  onSelectResult,
  onGoTo,
  onOpenStop,
  onOpenPlanner,
}: SearchBarProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [placeTerm, setPlaceTerm] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const recentSearches = useSyncExternalStore(
    recentsStore.subscribe,
    recentsStore.read,
    recentsStore.readOnServer,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const indexedStations = useMemo<IndexedSelection[]>(() => {
    return Object.entries(stations ?? {}).map(([stationCode, station]) => {
      const selection = stationSelection(stationCode, station.nome, station.linha);
      return {
        selection,
        text: searchable(`Estação ${selection.title} ${selection.subtitle} ${stationCode}`),
      };
    });
  }, [stations]);

  const trimmedQuery = query.trim();

  const { data: lineNames } = useQuery({
    queryKey: transportQueryKeys.bus.lineNames(),
    queryFn: getLineNames,
    enabled: isExpanded,
    staleTime: Infinity,
    retry: false,
  });

  // Filter stations and lines independently so neither category can starve the other.
  const indexedLines = useMemo(() => indexLines(lines, lineNames), [lines, lineNames]);
  const foundLines = useMemo(() => findLines(indexedLines, trimmedQuery), [indexedLines, trimmedQuery]);
  const lineResults = useMemo(
    () => foundLines.lines.slice(0, MAX_LINE_RESULTS).map((line) => lineSelection(line, lineNames?.get(line))),
    [foundLines, lineNames],
  );
  const moreLines = foundLines.lines.length - lineResults.length;

  const stationResults = useMemo(() => {
    const words = searchWords(trimmedQuery);
    if (words.length === 0) return [];
    const matches: SearchSelection[] = [];
    for (const item of indexedStations) {
      if (words.every((word) => hasWord(item.text, word))) {
        matches.push(item.selection);
        if (matches.length >= MAX_STATION_RESULTS) break;
      }
    }
    return matches;
  }, [indexedStations, trimmedQuery]);

  // Synchronous focus inside click handler so iOS Safari opens the virtual keyboard reliably.
  const handleExpand = useCallback(() => {
    setIsExpanded(true);
    setIsFocused(true);
    inputRef.current?.focus();
  }, []);

  const handleCollapse = useCallback(() => {
    setIsExpanded(false);
    setQuery("");
    setPlaceTerm("");
    setIsFocused(false);
    setActiveId(null);
    inputRef.current?.blur();
  }, []);

  // Places come from the server and cost quota, so wait for typing to settle.
  useEffect(() => {
    if (!isExpanded) return;
    const timer = window.setTimeout(() => setPlaceTerm(trimmedQuery), 500);
    return () => window.clearTimeout(timer);
  }, [isExpanded, trimmedQuery]);

  const placesQuery = useQuery({
    queryKey: transportQueryKeys.journey.places(placeTerm),
    queryFn: ({ signal }) => getPlaces(placeTerm, signal),
    enabled: isExpanded && placeTerm.length >= 3 && placeTerm.length <= 100,
    staleTime: 300000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const placesPending = placeTerm !== trimmedQuery || placesQuery.isFetching;

  // Keep room for addresses: the server lists stops first and they would fill the list.
  const places = useMemo(() => {
    const allPlaces = placesQuery.data?.places ?? [];
    return [
      ...allPlaces.filter((place) => place.kind !== "address").slice(0, 4),
      ...allPlaces.filter((place) => place.kind === "address").slice(0, 3),
    ];
  }, [placesQuery.data]);

  const handleResultClick = useCallback(
    (result: SearchSelection) => {
      onSelectResult(result);
      rememberSearch(result);
      handleCollapse();
    },
    [handleCollapse, onSelectResult],
  );

  const handleGoTo = useCallback(
    (place: Place) => {
      onGoTo?.(place);
      handleCollapse();
    },
    [handleCollapse, onGoTo],
  );

  /** A stop opens its departures. Any other place is somewhere to go. */
  const handlePlace = useCallback(
    (place: Place) => {
      if (place.kind !== "bus" || !place.stopId || !onOpenStop) return handleGoTo(place);
      onOpenStop({ stopId: place.stopId, name: place.name, lat: place.lat, lng: place.lng, lines: [] });
      handleCollapse();
    },
    [handleCollapse, handleGoTo, onOpenStop],
  );

  const handleSearch = useCallback((searchQuery: string) => {
    setQuery(searchQuery);
    setActiveId(null);
  }, []);

  // Attach global listeners only while expanded, using pointerdown for unified touch/mouse handling.
  useEffect(() => {
    if (!isExpanded) return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleCollapse();
      }
    };

    const handlePointerDownOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        handleCollapse();
      }
    };

    document.addEventListener("keydown", handleGlobalKeyDown);
    document.addEventListener("pointerdown", handlePointerDownOutside);
    return () => {
      document.removeEventListener("keydown", handleGlobalKeyDown);
      document.removeEventListener("pointerdown", handlePointerDownOutside);
    };
  }, [isExpanded, handleCollapse]);

  const showDropdown = isExpanded && (trimmedQuery.length > 0 || isFocused);

  // Build flat keyboard-navigable option list matching the rendered sections in order.
  const navigableOptions = useMemo<SearchOption[]>(() => {
    if (!showDropdown) return [];
    if (trimmedQuery.length === 0) {
      return recentSearches.map((selection, idx) => ({
        optionId: `search-opt-recent-${idx}`,
        kind: "selection",
        selection,
      }));
    }
    const list: SearchOption[] = [];
    const addLines = () => lineResults.forEach((selection, idx) => {
      list.push({ optionId: `search-opt-line-${idx}`, kind: "selection", selection });
    });
    if (foundLines.byNumber) addLines();
    stationResults.forEach((selection, idx) => {
      list.push({ optionId: `search-opt-station-${idx}`, kind: "selection", selection });
    });
    if (placeTerm.length >= 3 && !placesPending) {
      places.forEach((place, idx) => {
        list.push({ optionId: `search-opt-place-${idx}`, kind: "place", place });
      });
    }
    if (!foundLines.byNumber) addLines();
    return list;
  }, [showDropdown, trimmedQuery.length, recentSearches, foundLines.byNumber, lineResults, stationResults, placeTerm.length, placesPending, places]);

  // By id, not position: places arrive later and go above the lines.
  const activeIndex = navigableOptions.findIndex((option) => option.optionId === activeId);
  const activeOption = navigableOptions[activeIndex] ?? null;

  useEffect(() => {
    if (!activeOption) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(activeOption.optionId)?.scrollIntoView({
      block: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [activeOption]);

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown) return;

    if (e.key === "Escape") {
      e.preventDefault();
      handleCollapse();
      return;
    }

    if (navigableOptions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveId(navigableOptions[(activeIndex + 1) % navigableOptions.length].optionId);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveId(navigableOptions.at(activeIndex <= 0 ? -1 : activeIndex - 1)!.optionId);
      return;
    }

    // A phone has no arrows: with a line number typed, its search key opens the first line.
    const chosen = activeOption ?? (foundLines.byNumber ? navigableOptions[0] : null);
    if (e.key === "Enter" && chosen) {
      e.preventDefault();
      if (chosen.kind === "selection") {
        handleResultClick(chosen.selection);
      } else {
        handlePlace(chosen.place);
      }
    }
  };

  const linesMissing = !isLoading && lines.length === 0;
  const searchesPlaces = trimmedQuery.length >= 3;
  const noMatchesYet =
    !isLoading &&
    !linesMissing &&
    lineResults.length === 0 &&
    stationResults.length === 0 &&
    !searchesPlaces;
  const noResultsAnywhere =
    !isLoading &&
    !linesMissing &&
    !placesPending &&
    !placesQuery.error &&
    lineResults.length === 0 &&
    stationResults.length === 0 &&
    searchesPlaces &&
    places.length === 0;

  const lineSection = lineResults.length > 0 && (
    <div role="group" aria-labelledby="search-group-lines">
      <div
        role="presentation"
        id="search-group-lines"
        className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-foreground/75"
      >
        Linhas de ônibus
      </div>
      <div className="space-y-0.5">
        {lineResults.map((result, idx) => {
          const optionId = `search-opt-line-${idx}`;
          return (
            <OptionRow
              key={result.id}
              id={optionId}
              active={optionId === activeId}
              icon={<Bus className="h-4 w-4" aria-hidden />}
              title={result.title}
              subtitle={result.subtitle}
              onHover={() => setActiveId(optionId)}
              onSelect={() => handleResultClick(result)}
            />
          );
        })}
      </div>
      {moreLines > 0 && !foundLines.byNumber && (
        <p className="px-2.5 pt-1 text-xs text-foreground/75">
          {moreLines === 1 ? "Há mais 1 linha." : `Há mais ${moreLines} linhas.`} Escreva também o outro lugar, como
          &ldquo;Gama W3 Sul&rdquo;.
        </p>
      )}
    </div>
  );

  return (
    <>
      <div
        onClick={handleCollapse}
        className={cn(
          "fixed inset-0 z-20 bg-foreground/20 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none md:hidden",
          isExpanded ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        aria-hidden="true"
      />

      <div
        ref={containerRef}
        data-map-inset="search"
        // Tabbing out closes it. Taps on something that takes no focus have no relatedTarget.
        onBlur={(e) => {
          if (isExpanded && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) handleCollapse();
        }}
        className={cn(
          "fixed z-30 transition-all duration-200 ease-out motion-reduce:transition-none",
          isExpanded
            ? "z-40 inset-x-0 top-0 mx-0 md:inset-x-auto md:left-[96px] md:top-4 md:w-[360px] lg:w-[400px]"
            : "top-[max(1rem,env(safe-area-inset-top))] left-1/2 w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 md:left-[96px] md:top-4 md:w-[360px] md:max-w-none md:translate-x-0 lg:w-[400px]",
        )}
      >
        <div
          className={cn(
            "glass-bar overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none",
            isExpanded ? "rounded-b-[1.5rem] md:rounded-full" : "rounded-full",
          )}
        >
          <div className={isExpanded ? "safe-top md:pt-0" : undefined}>
            <div
              className={cn(
                "flex items-center transition-all duration-200 motion-reduce:transition-none",
                isExpanded ? "gap-1.5 px-2 py-2 md:py-1.5" : "gap-1 px-1.5 py-1.5",
              )}
            >
              <button
                type="button"
                onClick={isExpanded ? handleCollapse : handleExpand}
                className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={isExpanded ? "Fechar busca" : "Buscar"}
              >
                {isExpanded ? (
                  <ArrowLeft className="h-5 w-5" aria-hidden />
                ) : (
                  <Search className="h-5 w-5" aria-hidden />
                )}
              </button>

              <div className="relative min-w-0 flex-1">
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={100}
                  value={query}
                  onChange={(e) => handleSearch(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  onFocus={() => {
                    setIsFocused(true);
                    if (!isExpanded) setIsExpanded(true);
                  }}
                  placeholder={isExpanded ? "Buscar linha, estação ou lugar" : "Buscar linha ou lugar"}
                  enterKeyHint="search"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full min-w-0 bg-transparent px-1 py-2 text-base font-medium text-foreground text-ellipsis placeholder:text-foreground/65 outline-none"
                  aria-label="Campo de busca"
                  aria-expanded={showDropdown}
                  aria-controls={showDropdown ? "search-results" : undefined}
                  aria-activedescendant={activeOption?.optionId}
                  aria-autocomplete="list"
                  role="combobox"
                />
              </div>

              {query && (
                <button
                  type="button"
                  onClick={() => {
                    handleSearch("");
                    setPlaceTerm("");
                    inputRef.current?.focus();
                  }}
                  className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Limpar busca"
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              )}

              {!isExpanded && !query && (
                <button
                  type="button"
                  onClick={onOpenPlanner}
                  aria-label="Traçar rota"
                  className="glass-interactive flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-cta px-3 text-sm font-semibold text-cta-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Route className="h-[18px] w-[18px]" aria-hidden />
                  <span className="max-[359px]:hidden">Rota</span>
                </button>
              )}

              {!isExpanded && <ThemeToggle className="hidden md:inline-flex" />}
            </div>
          </div>
        </div>

        {showDropdown && (
          <div
            id="search-results"
            role="listbox"
            aria-label="Resultados da busca"
            className="glass-card-elevated mx-2 mt-2 max-h-[65dvh] overflow-y-auto rounded-[1.5rem] px-2.5 py-2.5 md:mx-0 md:max-h-[60dvh]"
          >
            {trimmedQuery.length === 0 ? (
              <div role="group" aria-labelledby="search-group-recents">
                <div
                  role="presentation"
                  id="search-group-recents"
                  className="px-2.5 pb-1.5 pt-0.5 text-xs font-semibold text-foreground/75"
                >
                  Recentes
                </div>
                {recentSearches.length === 0 ? (
                  <div className="glass-card rounded-[1.25rem] px-3.5 py-3 text-sm text-foreground/80">
                    <p className="font-semibold text-foreground">
                      Busque uma linha, estação do metrô ou endereço.
                    </p>
                    <p className="mt-1 text-xs text-foreground/75">
                      Ex.: 0.110, Rodoviária, Estação Central
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {recentSearches.map((result, idx) => {
                      const optionId = `search-opt-recent-${idx}`;
                      return (
                        <OptionRow
                          key={result.id}
                          id={optionId}
                          active={optionId === activeId}
                          icon={
                            result.type === "line" ? (
                              <Bus className="h-4 w-4" aria-hidden />
                            ) : (
                              <TrainFront className="h-4 w-4" aria-hidden />
                            )
                          }
                          title={result.title}
                          subtitle={result.subtitle}
                          onHover={() => setActiveId(optionId)}
                          onSelect={() => handleResultClick(result)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {isLoading && <SearchSkeleton rows={2} label="Carregando linhas e estações…" />}

                {foundLines.byNumber && lineSection}

                {stationResults.length > 0 && (
                  <div role="group" aria-labelledby="search-group-stations">
                    <div
                      role="presentation"
                      id="search-group-stations"
                      className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-foreground/75"
                    >
                      Estações do metrô
                    </div>
                    <div className="space-y-0.5">
                      {stationResults.map((result, idx) => {
                        const optionId = `search-opt-station-${idx}`;
                        return (
                          <OptionRow
                            key={result.id}
                            id={optionId}
                            active={optionId === activeId}
                            icon={<TrainFront className="h-4 w-4" aria-hidden />}
                            title={result.title}
                            subtitle={result.subtitle}
                            onHover={() => setActiveId(optionId)}
                            onSelect={() => handleResultClick(result)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                {searchesPlaces && (
                  <div role="group" aria-labelledby="search-group-places">
                    <div
                      role="presentation"
                      id="search-group-places"
                      className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-foreground/75"
                    >
                      Lugares e paradas
                    </div>
                    {placesPending && <SearchSkeleton rows={3} label="Buscando lugares…" />}
                    {!placesPending && placesQuery.error && (
                      <p role="status" className="glass-card rounded-[1.25rem] px-3.5 py-2.5 text-sm text-foreground/80">
                        A busca de lugares está indisponível agora.
                        {!linesMissing && " Você ainda pode buscar linhas e estações."}
                      </p>
                    )}
                    {!placesPending && places.length > 0 && (
                      <div className="space-y-0.5">
                        {places.map((place, idx) => {
                          const optionId = `search-opt-place-${idx}`;
                          return (
                            <OptionRow
                              key={place.id ?? `${place.lat}:${place.lng}:${idx}`}
                              id={optionId}
                              active={optionId === activeId}
                              icon={
                                place.kind === "metro" ? (
                                  <TrainFront className="h-4 w-4" aria-hidden />
                                ) : (
                                  <MapPin className="h-4 w-4" aria-hidden />
                                )
                              }
                              title={place.name}
                              subtitle={place.kind === "bus" && place.stopId ? "Parada: ver próximos ônibus" : <PlaceHint label={placeKindLabel(place)} />}
                              trailing="Traçar rota"
                              onTrailing={place.kind === "bus" && place.stopId && onOpenStop ? () => handleGoTo(place) : undefined}
                              onHover={() => setActiveId(optionId)}
                              onSelect={() => handlePlace(place)}
                            />
                          );
                        })}
                      </div>
                    )}
                    {!placesPending && !placesQuery.error && places.length === 0 && !noResultsAnywhere && (
                      <p className="px-2.5 py-2 text-sm text-foreground/75">Nenhum lugar encontrado com esse nome.</p>
                    )}
                  </div>
                )}

                {!foundLines.byNumber && lineSection}

                {linesMissing && (
                  <p role="status" className="glass-card rounded-[1.25rem] px-3.5 py-2.5 text-sm text-foreground/80">
                    As linhas de ônibus não carregaram. Confira a internet e busque de novo.
                  </p>
                )}

                {noMatchesYet && (
                  <div className="glass-card rounded-[1.25rem] px-3.5 py-2.5 text-sm text-foreground/80">
                    <p>Nenhuma linha ou estação encontrada. Digite pelo menos 3 letras para buscar paradas e destinos.</p>
                    <p className="mt-1 text-xs text-foreground/75">Ex.: 0.110, Rodoviária, Estação Central</p>
                  </div>
                )}

                {noResultsAnywhere && (
                  <div className="glass-card rounded-[1.25rem] px-3.5 py-2.5 text-sm text-foreground/80">
                    <p>Nenhum resultado encontrado para &ldquo;{placeTerm}&rdquo;.</p>
                    <p className="mt-1 text-xs text-foreground/75">Ex.: 0.110, Rodoviária, Estação Central</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
