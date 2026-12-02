"use client";

import { useState, useRef, useEffect, useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bus,
  MapPin,
  Route,
  Search,
  TrainFront,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { MetroStationsResponse, SearchSelection } from "@/lib/transport/types";
import { getPlaces, placeKindLabel, type Place } from "@/lib/transport/journeys";
import { recentsStore, rememberSearch } from "@/lib/navigation/selection-store";
import ThemeToggle from "./ThemeToggle";

function ResultRow({ icon, title, subtitle, trailing, onClick }: {
  icon: ReactNode; title: string; subtitle: string; trailing?: string; onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="glass-interactive flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted/80 text-foreground">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
        </span>
        {trailing && (
          <span className="glass-pill shrink-0 px-2.5 py-1 text-xs font-semibold text-foreground">
            {trailing}
          </span>
        )}
      </button>
    </li>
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

const MAX_RESULTS = 20;

interface SearchBarProps {
  lines: string[];
  stations?: MetroStationsResponse;
  isLoading?: boolean;
  onSelectResult: (result: SearchSelection) => void;
  onPlanRoute?: () => void;
  onGoTo?: (place: Place) => void;
}

export default function SearchBar({
  lines,
  stations,
  isLoading = false,
  onSelectResult,
  onPlanRoute,
  onGoTo,
}: SearchBarProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const recentSearches = useSyncExternalStore(recentsStore.subscribe, recentsStore.read, recentsStore.readOnServer);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const focusTimerRef = useRef<number | null>(null);

  const searchableItems = useMemo<SearchSelection[]>(() => {
    const stationItems: SearchSelection[] = Object.entries(stations ?? {}).map(
      ([stationCode, station]) => ({
        id: `station-${stationCode}`,
        type: "station",
        title: station.nome,
        subtitle: `Metrô DF - Linha ${station.linha}`,
        stationCode,
      })
    );

    const lineItems: SearchSelection[] = lines.map((line) => ({
      id: `line-${line}`,
      type: "line",
      title: `Linha ${line}`,
      subtitle: "Ônibus DF",
      shortName: line,
    }));

    return [...stationItems, ...lineItems];
  }, [lines, stations]);

  const filteredResults = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) {
      return [];
    }

    return searchableItems
      .filter(
        (item) =>
          item.title.toLowerCase().includes(normalizedQuery) ||
          item.subtitle.toLowerCase().includes(normalizedQuery)
      )
      .slice(0, MAX_RESULTS);
  }, [query, searchableItems]);

  const handleExpand = useCallback(() => {
    setIsExpanded(true);
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      inputRef.current?.focus();
    }, 60);
  }, []);

  const handleCollapse = useCallback(() => {
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    setIsExpanded(false);
    setQuery("");
    setIsFocused(false);
    inputRef.current?.blur();
  }, []);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  const handleResultClick = useCallback(
    (result: SearchSelection) => {
      onSelectResult(result);
      rememberSearch(result);
      handleCollapse();
    },
    [handleCollapse, onSelectResult]
  );

  const trimmedQuery = query.trim();
  const lineResults = filteredResults.filter((item) => item.type === "line").slice(0, 6);
  const stationResults = filteredResults.filter((item) => item.type === "station").slice(0, 4);

  // Places come from the server and cost quota, so wait for typing to settle.
  const [placeTerm, setPlaceTerm] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setPlaceTerm(trimmedQuery), 500);
    return () => window.clearTimeout(timer);
  }, [trimmedQuery]);

  const placesQuery = useQuery({
    queryKey: ["journey", "places", placeTerm],
    queryFn: ({ signal }) => getPlaces(placeTerm, signal),
    enabled: isExpanded && placeTerm.length >= 3 && placeTerm.length <= 100,
    staleTime: 300000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const placesPending = placeTerm !== trimmedQuery || placesQuery.isFetching;

  // Keep room for addresses: the server lists stops first and they would fill the list.
  const allPlaces = placesQuery.data?.places ?? [];
  const places = [
    ...allPlaces.filter((place) => place.kind !== "address").slice(0, 4),
    ...allPlaces.filter((place) => place.kind === "address").slice(0, 3),
  ];

  const handleGoTo = useCallback(
    (place: Place) => {
      onGoTo?.(place);
      handleCollapse();
    },
    [handleCollapse, onGoTo]
  );

  const handleSearch = useCallback((searchQuery: string) => {
    setQuery(searchQuery);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isExpanded) {
        handleCollapse();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isExpanded, handleCollapse]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node) &&
        isExpanded
      ) {
        handleCollapse();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isExpanded, handleCollapse]);

  const showDropdown = isExpanded && (trimmedQuery.length > 0 || isFocused);
  const noMatchesYet =
    !isLoading &&
    lineResults.length === 0 &&
    stationResults.length === 0 &&
    placeTerm.length < 3;
  const noResultsAnywhere =
    !isLoading &&
    !placesPending &&
    !placesQuery.error &&
    lineResults.length === 0 &&
    stationResults.length === 0 &&
    placeTerm.length >= 3 &&
    places.length === 0;

  return (
    <>
      <div
        onClick={handleCollapse}
        className={cn(
          "fixed inset-0 z-20 bg-foreground/20 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none md:hidden",
          isExpanded ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        aria-hidden="true"
      />

      <div
        ref={containerRef}
        className={cn(
          "fixed z-30 transition-all duration-200 ease-out motion-reduce:transition-none",
          isExpanded
            ? "inset-x-0 top-0 mx-0 md:inset-x-auto md:left-4 md:top-4 md:w-[392px] lg:w-[412px]"
            : "top-[max(1rem,env(safe-area-inset-top))] left-1/2 w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 md:left-4 md:top-4 md:w-[392px] md:max-w-none md:translate-x-0 lg:w-[412px]"
        )}
      >
        <div
          className={cn(
            "glass-bar overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none",
            isExpanded ? "rounded-b-[1.75rem] md:rounded-3xl" : "rounded-full"
          )}
        >
          <div className={isExpanded ? "safe-top md:pt-0" : undefined}>
            <div
              className={cn(
                "flex items-center transition-all duration-200 motion-reduce:transition-none",
                isExpanded ? "gap-1.5 px-2 py-2.5" : "gap-1 px-1.5 py-1.5"
              )}
            >
              <button
                type="button"
                onClick={isExpanded ? handleCollapse : handleExpand}
                className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  value={query}
                  onChange={(e) => handleSearch(e.target.value)}
                  onFocus={() => {
                    setIsFocused(true);
                    if (!isExpanded) handleExpand();
                  }}
                  placeholder={isExpanded ? "Buscar linha, estação ou lugar" : "Buscar linha ou lugar"}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full min-w-0 bg-transparent px-1 py-2 text-base font-medium text-foreground text-ellipsis placeholder:text-muted-foreground outline-none"
                  aria-label="Campo de busca"
                  aria-expanded={showDropdown}
                  aria-controls="search-results"
                  aria-autocomplete="list"
                  role="combobox"
                />
              </div>

              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    handleSearch("");
                    inputRef.current?.focus();
                  }}
                  className="touch-target glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Limpar busca"
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPlanRoute}
                  className="glass-interactive flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3 min-[360px]:px-3.5 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Traçar rota"
                >
                  <Route className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="hidden min-[360px]:inline">Rotas</span>
                </button>
              )}

              {!isExpanded && <ThemeToggle />}
            </div>
          </div>

          <div
            id="search-results"
            role="listbox"
            className={cn(
              "overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none",
              showDropdown ? "max-h-[65dvh] opacity-100 md:max-h-[60dvh]" : "max-h-0 opacity-0"
            )}
          >
            <div className="max-h-[65dvh] overflow-y-auto border-t border-border/60 px-2.5 py-2.5 md:max-h-[60dvh]">
              {trimmedQuery.length === 0 ? (
                <section aria-label="Buscas recentes">
                  <h3 className="px-2.5 pb-1.5 pt-0.5 text-xs font-semibold text-muted-foreground">Recentes</h3>
                  {recentSearches.length === 0 ? (
                    <div className="rounded-2xl border border-border/50 px-3 py-3 text-sm text-muted-foreground">
                      <p className="font-medium text-foreground">
                        Busque uma linha, estação do metrô ou endereço.
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Ex.: 0.110, Rodoviária, Estação Central
                      </p>
                    </div>
                  ) : (
                    <ul className="space-y-0.5">
                      {recentSearches.map((result) => (
                        <ResultRow
                          key={result.id}
                          icon={
                            result.type === "line" ? (
                              <Bus className="h-4 w-4" aria-hidden />
                            ) : (
                              <TrainFront className="h-4 w-4" aria-hidden />
                            )
                          }
                          title={result.title}
                          subtitle={result.subtitle}
                          onClick={() => handleResultClick(result)}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              ) : (
                <div className="space-y-2">
                  {isLoading && <SearchSkeleton rows={2} label="Carregando linhas e estações…" />}

                  {lineResults.length > 0 && (
                    <section aria-label="Linhas de ônibus">
                      <h3 className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-muted-foreground">Linhas de ônibus</h3>
                      <ul className="space-y-0.5">
                        {lineResults.map((result) => (
                          <ResultRow
                            key={result.id}
                            icon={<Bus className="h-4 w-4" aria-hidden />}
                            title={result.title}
                            subtitle={result.subtitle}
                            onClick={() => handleResultClick(result)}
                          />
                        ))}
                      </ul>
                    </section>
                  )}

                  {stationResults.length > 0 && (
                    <section aria-label="Estações do metrô">
                      <h3 className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-muted-foreground">Estações do metrô</h3>
                      <ul className="space-y-0.5">
                        {stationResults.map((result) => (
                          <ResultRow
                            key={result.id}
                            icon={<TrainFront className="h-4 w-4" aria-hidden />}
                            title={result.title}
                            subtitle={result.subtitle}
                            onClick={() => handleResultClick(result)}
                          />
                        ))}
                      </ul>
                    </section>
                  )}

                  {placeTerm.length >= 3 && (
                    <section aria-label="Lugares e paradas">
                      <h3 className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-muted-foreground">Lugares e paradas</h3>
                      {placesPending && <SearchSkeleton rows={3} label="Buscando lugares…" />}
                      {!placesPending && placesQuery.error && (
                        <p role="status" className="rounded-xl border border-border/60 px-3 py-2.5 text-sm text-muted-foreground">
                          A busca de lugares está indisponível agora. Você ainda pode buscar linhas e estações.
                        </p>
                      )}
                      {!placesPending && places.length > 0 && (
                        <ul className="space-y-0.5">
                          {places.map((place, index) => (
                            <ResultRow
                              key={place.id ?? `${place.lat}:${place.lng}:${index}`}
                              icon={
                                place.kind === "metro" ? (
                                  <TrainFront className="h-4 w-4" aria-hidden />
                                ) : (
                                  <MapPin className="h-4 w-4" aria-hidden />
                                )
                              }
                              title={place.name}
                              subtitle={placeKindLabel(place)}
                              trailing="Traçar rota"
                              onClick={() => handleGoTo(place)}
                            />
                          ))}
                        </ul>
                      )}
                      {!placesPending && !placesQuery.error && places.length === 0 && !noResultsAnywhere && (
                        <p className="px-2.5 py-2 text-sm text-muted-foreground">Nenhum lugar encontrado com esse nome.</p>
                      )}
                    </section>
                  )}

                  {noMatchesYet && (
                    <div className="rounded-2xl border border-border/50 px-3 py-2.5 text-sm text-muted-foreground">
                      <p>Nenhuma linha ou estação encontrada. Digite pelo menos 3 letras para buscar paradas e destinos.</p>
                      <p className="mt-1 text-xs">Ex.: 0.110, Rodoviária, Estação Central</p>
                    </div>
                  )}

                  {noResultsAnywhere && (
                    <div className="rounded-2xl border border-border/50 px-3 py-2.5 text-sm text-muted-foreground">
                      <p>Nenhum resultado encontrado para &ldquo;{placeTerm}&rdquo;.</p>
                      <p className="mt-1 text-xs">Ex.: 0.110, Rodoviária, Estação Central</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
