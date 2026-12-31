"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, Pencil, RotateCcw } from "lucide-react";
import { useGeolocation } from "@/lib/hooks/useGeolocation";
import type { FavoriteStop } from "@/lib/navigation/favorite-stops";
import { watchedStop } from "@/lib/navigation/journey-guide";
import { HttpError } from "@/lib/transport/http";
import { emptyRouteReason, firstBus, firstBusesToWatch, rulesOutNearby, soonestBus, worthWaiting } from "@/lib/navigation/next-bus";
import { HERE_REQUEST, isOldHere, placeHere } from "@/lib/navigation/here";
import { recordRecentJourney, type RecentJourney } from "@/lib/navigation/recent-journeys";
import {
  CURRENT_LOCATION,
  clockWithDay,
  getJourneys,
  getLocationServices,
  journeyErrorMessage,
  localTime,
  pageFrom,
  timeWithDay,
  type JourneyOption,
  type JourneyPageCursor,
  type JourneyResponse,
  type Place,
} from "@/lib/transport/journeys";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import { useConnection } from "./ConnectionBanner";
import { formatDurationMinutes, getOptionTravelMinutes } from "@/lib/navigation/journey-fare";
import TurnstileWidget, { TURNSTILE_ENABLED, type TurnstileStatus } from "./TurnstileWidget";
import { isJourneyTimeWithinBackendWindow, type JourneyTimeMode } from "./journey/DepartureTimePicker";
import JourneyForm from "./journey/JourneyForm";
import JourneyOptionCard from "./journey/JourneyOptionCard";
import NearbyBuses from "./journey/NearbyBuses";
import SheetHandle, { JOURNEY_CARD, TripLine } from "./sheet/SheetHandle";
import { JOURNEY_SHEET, useDraggableSheet, useIsDesktop, type SnapPoint } from "./sheet/useDraggableSheet";
import { useTripArrivals } from "./shell/useTripArrivals";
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

const HINT_BUTTON =
  "glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-foreground/20 bg-background/75 px-3.5 text-xs font-semibold text-foreground disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
  departureAt?: string;
  arriveBy?: string;
  page?: JourneyPageCursor;
  includeBike?: boolean;
  turnstileToken?: string;
  signal: AbortSignal;
  sequence: number;
}

/** A search as the passenger asked for it, and as it waits for the security check. */
interface SubmittedQuery {
  origin: Place;
  destination: Place;
  timeMode: JourneyTimeMode;
  targetTime: string | null;
  includeBike: boolean;
  page: JourneyPageCursor | null;
}

export interface JourneyPanelProps {
  origin: Place | null;
  destination: Place | null;
  autoPlanKey?: number;
  /** A search was already made: changes to it wait for the button. */
  searched: boolean;
  /** On phones, the routes found are a card over the map and the form is a screen of its own. */
  view: "form" | "results";
  onView: (view: "form" | "results") => void;
  /** Searches with what is in the form. */
  onPlan: () => void;
  /** The route to draw on the map while the passenger compares them. */
  onPreview: (option: JourneyOption | null) => void;
  onSnap: (snap: SnapPoint) => void;
  /** Controls modal visibility and focus lifecycle. */
  open: boolean;
  /** Opens at the routes already found instead of the form. */
  resume: boolean;
  onOrigin: (p: Place | null) => void;
  onDestination: (p: Place | null) => void;
  onPick: (field: "origin" | "destination") => void;
  onClose: () => void;
  onSelect: (option: JourneyOption) => void;
  onOpenStop: (stop: FavoriteStop) => void;
}

export default function JourneyPanel({
  origin,
  destination,
  autoPlanKey = 0,
  searched,
  view,
  onView,
  onPlan,
  onPreview,
  onSnap,
  open: isOpen,
  resume,
  onOrigin,
  onDestination,
  onPick,
  onClose,
  onSelect,
  onOpenStop,
}: JourneyPanelProps) {
  const isDesktop = useIsDesktop();
  const closeRef = useRef(onClose);
  const resumeRef = useRef(resume);

  useEffect(() => {
    closeRef.current = onClose;
    resumeRef.current = resume;
  }, [onClose, resume]);

  const now = useVisibleClock();
  const visible = usePageVisible();

  const services = useQuery({
    queryKey: ["journey", "location-services"],
    queryFn: ({ signal }) => getLocationServices(signal),
    enabled: visible && isOpen,
    staleTime: 30_000,
    retry: false,
  });

  const temporalPlanning = services.data?.temporalPlanning === true;

  const [timeMode, setTimeMode] = useState<JourneyTimeMode>("now");
  const [targetTime, setTargetTime] = useState<string | null>(null);
  const [includeBike, setIncludeBike] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [turnstileStatus, setTurnstileStatus] = useState<TurnstileStatus>("working");
  const [turnstileRun, setTurnstileRun] = useState(0);
  const [pending, setPending] = useState<SubmittedQuery | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  /** The place that waits for the GPS, and why it did not come. */
  const [locateFailure, setLocateFailure] = useState<{ end: "origin" | "destination"; message: string } | null>(null);
  const [lastSubmitted, setLastSubmitted] = useState<SubmittedQuery | null>(
    null,
  );
  const [journeyData, setJourneyData] = useState<JourneyResponse | null>(null);
  const [journeyError, setJourneyError] = useState<unknown>(null);
  const [sort, setSort] = useState<JourneySortMode>("recommended");

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const handledAutoKeyRef = useRef(0);
  const originRef = useRef(origin);
  const destinationRef = useRef(destination);
  const timeModeRef = useRef(timeMode);
  const targetTimeRef = useRef(targetTime);
  const includeBikeRef = useRef(includeBike);

  useEffect(() => {
    originRef.current = origin;
  }, [origin]);

  useEffect(() => {
    destinationRef.current = destination;
  }, [destination]);

  useEffect(() => {
    timeModeRef.current = timeMode;
  }, [timeMode]);

  useEffect(() => {
    targetTimeRef.current = targetTime;
  }, [targetTime]);

  useEffect(() => {
    includeBikeRef.current = includeBike;
  }, [includeBike]);

  const {
    isLocating: autoLocating,
    permission: locationPermission,
    locate: locateAutoOrigin,
    cancel: cancelAutoGeo,
    clearError: clearAutoGeoError,
  } = useGeolocation();

  // POST /journeys uses useMutation so BACKEND_BACK_EVENT query invalidations never replay consumed Turnstile tokens.
  const journeyMutation = useMutation({
    mutationFn: (vars: JourneyRequestVars) => {
      const hasExtendedOptions =
        Boolean(vars.arriveBy) || Boolean(vars.page) || vars.includeBike === true;
      return getJourneys(
        vars.origin,
        vars.destination,
        vars.signal,
        vars.turnstileToken,
        vars.departureAt,
        hasExtendedOptions
          ? {
              arriveBy: vars.arriveBy,
              page: vars.page,
              includeBike: vars.includeBike,
            }
          : undefined,
      );
    },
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

  const turnstileStatusRef = useRef(turnstileStatus);
  useEffect(() => {
    turnstileStatusRef.current = turnstileStatus;
  }, [turnstileStatus]);
  /** The check of this search stopped to ask something of the passenger. */
  const checkStoppedRef = useRef(false);
  const handleTurnstileStatus = useCallback((status: TurnstileStatus) => {
    setTurnstileStatus(status);
    if (status !== "working") checkStoppedRef.current = true;
  }, []);
  const startSearch = useCallback((query: SubmittedQuery) => {
    setPending(query);
    // Asking for routes is also asking for another try at a check that had failed.
    if (turnstileStatusRef.current === "failed") setTurnstileRun((run) => run + 1);
  }, []);

  /** The GPS is being asked for a search, and not to fill the form: changing the search gives it up. */
  const searchLocatingRef = useRef(false);
  const cancelSearchLocating = useCallback(() => {
    if (!searchLocatingRef.current) return;
    searchLocatingRef.current = false;
    cancelAutoGeo();
  }, [cancelAutoGeo]);

  // Any change to the search makes its pending automatic plan and its error obsolete.
  const cancelInFlightRequest = useCallback(() => {
    cancelSearchLocating();
    setPending(null);
    setJourneyError(null);
    if (abortRef.current) {
      requestSeqRef.current += 1;
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [cancelSearchLocating]);

  /** Puts where the passenger is now in one end of the search. When it does not come, the old place goes away too. */
  const locateEnd = useCallback(
    (end: "origin" | "destination", done: (here: Place) => void) => {
      cancelInFlightRequest();
      setLocateFailure(null);
      searchLocatingRef.current = true;
      const put = end === "origin" ? onOrigin : onDestination;
      locateAutoOrigin({
        ...HERE_REQUEST,
        onSuccess: (coords) => {
          searchLocatingRef.current = false;
          const here = placeHere(coords);
          put(here);
          done(here);
        },
        onError: (_kind, message) => {
          searchLocatingRef.current = false;
          put(null);
          setLocateFailure({ end, message: `${message} Ou escolha ${end === "origin" ? "de onde você sai" : "para onde vai"}.` });
        },
      });
    },
    [cancelInFlightRequest, locateAutoOrigin, onDestination, onOrigin],
  );

  const submitJourneys = useCallback(
    (params: SubmittedQuery & { token: string; temporalPlanning: boolean }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const sequence = ++requestSeqRef.current;

      const effectiveTemporal = params.temporalPlanning;
      const effectiveTimeMode: JourneyTimeMode =
        !effectiveTemporal && params.timeMode === "arrive"
          ? "depart"
          : params.timeMode;
      const normalizedTargetTime =
        effectiveTimeMode === "now" ? null : params.targetTime;
      const effectiveIncludeBike = effectiveTemporal && params.includeBike;
      const effectivePage = effectiveTemporal ? params.page : null;

      setLastSubmitted({
        origin: params.origin,
        destination: params.destination,
        timeMode: effectiveTimeMode,
        targetTime: normalizedTargetTime,
        includeBike: effectiveIncludeBike,
        page: effectivePage,
      });
      setPending(null);
      setJourneyData(null);
      setJourneyError(null);
      setChosenId(null);
      // Each token is good for one request: ask for the next one as this one leaves.
      if (TURNSTILE_ENABLED) {
        setTurnstileToken("");
        setTurnstileResetKey((k) => k + 1);
      }

      mutateJourneysRef.current({
        origin: params.origin,
        destination: params.destination,
        departureAt:
          !effectivePage && effectiveTimeMode === "depart"
            ? (normalizedTargetTime ?? undefined)
            : undefined,
        arriveBy:
          !effectivePage && effectiveTimeMode === "arrive"
            ? (normalizedTargetTime ?? undefined)
            : undefined,
        page: effectivePage ?? undefined,
        includeBike: effectiveIncludeBike ? true : undefined,
        turnstileToken: params.token || undefined,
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
      cancelInFlightRequest();
      setLocateFailure(null);
      onOrigin(place);
    },
    [cancelAutoGeo, clearAutoGeoError, cancelInFlightRequest, onOrigin],
  );

  const handleDestinationChange = useCallback(
    (place: Place | null) => {
      cancelInFlightRequest();
      setLocateFailure(null);
      onDestination(place);
    },
    [cancelInFlightRequest, onDestination],
  );

  const handleRecent = ({ origin: from, destination: to }: RecentJourney) => {
    // Kept only as a name: the passenger may be somewhere else by now.
    const isHere = (place: Place) => place.name === CURRENT_LOCATION;
    // Cleared first: the old destination with the new origin would already be a search.
    handleDestinationChange(null);
    handleOriginChange(isHere(from) ? null : from);
    handleDestinationChange(isHere(to) ? null : to);
    if (!isHere(from) && !isHere(to)) return;
    locateEnd(isHere(from) ? "origin" : "destination", () => {});
  };

  const handleSwap = useCallback(() => {
    cancelAutoGeo();
    clearAutoGeoError();
    cancelInFlightRequest();
    setLocateFailure(null);
    onDestination(null);
    onOrigin(destination);
    onDestination(origin);
  }, [
    cancelAutoGeo,
    clearAutoGeoError,
    cancelInFlightRequest,
    destination,
    onDestination,
    onOrigin,
    origin,
  ]);

  const handleTimeChange = useCallback(
    (nextMode: JourneyTimeMode, nextIso: string | null) => {
      cancelInFlightRequest();
      setTimeMode(nextMode);
      setTargetTime(nextMode === "now" ? null : nextIso);
    },
    [cancelInFlightRequest],
  );

  const handleIncludeBikeChange = useCallback(
    (nextIncludeBike: boolean) => {
      cancelInFlightRequest();
      setIncludeBike(nextIncludeBike);
    },
    [cancelInFlightRequest],
  );

  useEffect(() => {
    if (isOpen) return;
    searchLocatingRef.current = false;
    cancelAutoGeo();
    const frame = window.requestAnimationFrame(() => setPending(null));
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, cancelAutoGeo]);

  // Whoever already shared their location most often leaves from there. Decided once per opening,
  // so clearing the field does not bring it back.
  const originFilledRef = useRef(false);
  useEffect(() => {
    if (!isOpen) originFilledRef.current = false;
    else if (origin || destination) originFilledRef.current = true;
    if (!isOpen || originFilledRef.current || locationPermission !== "granted") return;
    originFilledRef.current = true;
    locateAutoOrigin({
      ...HERE_REQUEST,
      onSuccess: (coords) => {
        const input = document.getElementById("journey-origin") as HTMLInputElement | null;
        if (originRef.current || input?.value) return;
        onOrigin(placeHere(coords));
        if (document.activeElement === input) document.getElementById("journey-destination")?.focus();
      },
    });
  }, [isOpen, origin, destination, locationPermission, locateAutoOrigin, onOrigin]);

  // Searches by itself once both ends are known. Without an origin, it leaves from here.
  useEffect(() => {
    if (!autoPlanKey || handledAutoKeyRef.current === autoPlanKey || !destination) return;
    const frame = window.requestAnimationFrame(() => {
      if (handledAutoKeyRef.current === autoPlanKey) return;
      handledAutoKeyRef.current = autoPlanKey;
      setLocateFailure(null);
      const old = !origin || isOldHere(origin) ? "origin" : isOldHere(destination) ? "destination" : null;
      if (!old) {
        // The chosen time may have gone by since: whoever is still here leaves now.
        const late = !isJourneyTimeWithinBackendWindow(timeModeRef.current, targetTimeRef.current, Date.now());
        if (late) {
          setTimeMode("now");
          setTargetTime(null);
        }
        startSearch({
          origin: origin!,
          destination,
          timeMode: late ? "now" : timeModeRef.current,
          targetTime: late ? null : targetTimeRef.current,
          includeBike: includeBikeRef.current,
          page: null,
        });
        return;
      }
      // With where they are known, the search starts over from the top.
      locateEnd(old, onPlan);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoPlanKey, origin, destination, locateEnd, onPlan, startSearch]);

  useEffect(() => {
    if (!pending || (TURNSTILE_ENABLED && !turnstileToken)) return;
    const frame = window.requestAnimationFrame(() => {
      submitJourneys({ ...pending, token: turnstileToken, temporalPlanning });
      // Whoever got through the check inside the form is waiting for the routes, which are on the map.
      if (checkStoppedRef.current && !isDesktop) onView("results");
      checkStoppedRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pending, turnstileToken, temporalPlanning, submitJourneys, isDesktop, onView]);

  const rawOptions = useMemo(
    () => journeyData?.options ?? [],
    [journeyData],
  );
  const effectiveTimeMode: JourneyTimeMode =
    !temporalPlanning && timeMode === "arrive" ? "depart" : timeMode;
  const effectiveTargetTime =
    effectiveTimeMode === "now" ? null : targetTime;
  const effectiveIncludeBike = temporalPlanning && includeBike;

  const isCurrentSubmission =
    lastSubmitted !== null &&
    origin !== null &&
    destination !== null &&
    lastSubmitted.origin.lat === origin.lat &&
    lastSubmitted.origin.lng === origin.lng &&
    lastSubmitted.destination.lat === destination.lat &&
    lastSubmitted.destination.lng === destination.lng &&
    lastSubmitted.timeMode === effectiveTimeMode &&
    lastSubmitted.targetTime === effectiveTargetTime &&
    lastSubmitted.includeBike === effectiveIncludeBike;

  const latestArrivals = useTripArrivals(isOpen && isCurrentSubmission ? firstBusesToWatch(rawOptions, now) : []);
  const firstBuses = new Map(
    rawOptions.map((option) => {
      const leg = option.legs.find(({ mode }) => mode === "bus");
      return [option.id, firstBus(option, now, journeyData!.calculatedAt, latestArrivals(leg ? watchedStop(leg, "from") : null))];
    }),
  );
  const currentOptions = rawOptions.map((option) => firstBuses.get(option.id)?.option ?? option);
  const badgesByOptionId = computeJourneyBadges(currentOptions);
  const sortedOptions = sortJourneyOptions(currentOptions, sort);
  // Whoever has a time to arrive, or looks at earlier times, did not ask for the next bus.
  const nextBus = lastSubmitted?.timeMode === "arrive" || lastSubmitted?.page?.direction === "earlier" ? null : soonestBus([...firstBuses.values()]);
  const allMissed = rawOptions.length > 0 && rawOptions.every(({ id }) => firstBuses.get(id)?.inTime === false);
  const otherOptions = sortedOptions.filter(({ id }) => id !== nextBus?.option.id);


  // Looking onwards, the server also counts the wait before leaving: that order is of arrival.
  const byArrival = lastSubmitted?.page ? lastSubmitted.page.direction === "later" : lastSubmitted?.timeMode !== "arrive";

  /** The search waits for the passenger to get through the security check. */
  const blocked = pending !== null && turnstileStatus !== "working";
  const isLoading = journeyMutation.isPending || autoLocating || (pending !== null && !blocked);
  /** The search as it is in the form is already under way: there is only to go and see it. */
  const searching = (pending !== null && !blocked) || (journeyMutation.isPending && isCurrentSubmission);
  const canSearch = Boolean(origin && destination) && !isLoading;
  const canPaginate = temporalPlanning && canSearch;
  const earlierCursor = temporalPlanning
    ? pageFrom(journeyData?.pagination?.earlier, now)
    : null;
  const laterCursor = temporalPlanning
    ? pageFrom(journeyData?.pagination?.later, now)
    : null;
  const hasPagination = Boolean(earlierCursor || laterCursor);

  const addressesEnabled = Boolean(services.data?.addresses);
  const disconnected = useConnection().status !== "online";
  const usesGeoapify =
    addressesEnabled ||
    sortedOptions.some((option) =>
      option.legs.some((leg) => leg.walkingRoute === "geoapify"),
    );

  /** Other times of the same search keep its places. Any other search leaves from where the passenger is by now. */
  const withPlacesOfNow = (search: (origin: Place, destination: Place) => void) => {
    if (!origin || !destination || !canSearch) return;
    if (isOldHere(origin)) locateEnd("origin", (here) => search(here, destination));
    else if (isOldHere(destination)) locateEnd("destination", (here) => search(origin, here));
    else search(origin, destination);
  };

  const requestPage = (cursor: JourneyPageCursor | null, origin: Place, destination: Place) => {
    // The chosen time went by with the routes open: whoever is still here leaves now.
    const late = !cursor && !isJourneyTimeWithinBackendWindow(effectiveTimeMode, effectiveTargetTime, now);
    if (late) handleTimeChange("now", null);
    startSearch({
      origin,
      destination,
      timeMode: late ? "now" : effectiveTimeMode,
      targetTime: late ? null : effectiveTargetTime,
      includeBike: effectiveIncludeBike,
      page: cursor,
    });
  };

  const handleRequestPage = (cursor: JourneyPageCursor | null) => {
    if (origin && destination && canSearch) requestPage(cursor, origin, destination);
  };

  const handleSearchAgain = () =>
    withPlacesOfNow((origin, destination) => requestPage(pageFrom(lastSubmitted?.page, now), origin, destination));

  // Follows the hint of a search with no routes. Leaves some minutes to spare in case the measured walk is longer.
  const hint = journeyData?.hint;
  const handleFollowHint = (leaveAt: string) =>
    withPlacesOfNow((origin, destination) => {
      const nextTime = new Date(Date.parse(leaveAt) - 5 * 60_000).toISOString();
      handleTimeChange("depart", nextTime);
      startSearch({
        origin,
        destination,
        timeMode: "depart",
        targetTime: nextTime,
        includeBike: effectiveIncludeBike,
        page: null,
      });
    });

  const previewed = isCurrentSubmission && !isLoading
    ? (currentOptions.find(({ id }) => id === chosenId) ?? nextBus?.option ?? sortedOptions[0])
    : undefined;
  // The guide and the map follow the bus by its time in the search.
  const previewedRaw = rawOptions.find(({ id }) => id === previewed?.id) ?? null;
  useEffect(() => onPreview(previewedRaw), [previewedRaw, onPreview]);

  const found = isLoading || blocked || Boolean(journeyError) || (isCurrentSubmission && journeyData !== null);
  /** On phones, the routes are a card over the map. Without any to show, there is only the form. */
  const sheet = !isDesktop && view === "results" && found;
  const { sheetRef, currentSnap, sheetStyle, snapTo, toggle, sheetHandlers, handleKeyDown } = useDraggableSheet({
    isDesktop,
    isMobileDraggable: sheet && isOpen,
    selectionKey: "",
    layout: JOURNEY_SHEET,
    onSnap,
  });
  const collapsed = sheet && currentSnap === "peek";
  const contentRef = useRef<HTMLDivElement>(null);
  const hasRoute = Boolean(previewed);
  useEffect(() => {
    if (!sheet || (!isLoading && hasRoute)) return;
    contentRef.current?.scrollTo({ top: 0 });
    // Without a route the map has nothing to show, and the buses nearby do.
    const frame = window.requestAnimationFrame(() => snapTo(isLoading || blocked ? "half" : "full"));
    return () => window.cancelAnimationFrame(frame);
  }, [isLoading, blocked, hasRoute, sheet, snapTo]);

  const showPreviewed = () =>
    contentRef.current?.querySelector("li:has([aria-pressed=true])")?.scrollIntoView({ block: "start" });
  // Choosing another route is asking to see it: the card gives way to the map and stays on that route.
  const handlePreview = (id: string) => {
    setChosenId(id);
    if (!sheet) return;
    snapTo("half");
    window.requestAnimationFrame(showPreviewed);
  };
  // The form and the routes share one scroll on phones: each opens at what matters in it.
  useEffect(() => {
    if (isDesktop) return;
    contentRef.current?.scrollTo({ top: 0 });
    if (sheet) showPreviewed();
  }, [isDesktop, sheet]);

  // The form fills the panel: without this, nobody sees that the routes arrived below it.
  const resultsRef = useRef<HTMLDivElement>(null);
  const { isPending } = journeyMutation;
  useEffect(() => {
    if (!isDesktop || (!isPending && !journeyData && !journeyError)) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    resultsRef.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  }, [isDesktop, isPending, journeyData, journeyError]);

  // The focus goes back to where it was once the planner closes.
  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [isOpen]);

  // The form is a modal, with the focus kept in it. The card of the routes leaves the map in use.
  useEffect(() => {
    if (!isOpen) return;
    const dialog = sheetRef.current;

    const focusFrame = window.requestAnimationFrame(() => {
      if (!dialog) return;
      const results = resumeRef.current && dialog.querySelector<HTMLElement>("[data-results]");
      // The current location can fill the origin before this runs.
      const inputs = [...dialog.querySelectorAll<HTMLInputElement>("#journey-origin, #journey-destination")];
      const firstInput = inputs.find((input) => !input.value) ?? (isDesktop ? inputs[0] : undefined);
      if (sheet) {
        dialog.focus({ preventScroll: true });
      } else if (results) {
        results.focus({ preventScroll: true });
        results.scrollIntoView({ block: "start" });
      } else if (firstInput) {
        firstInput.focus();
      } else {
        dialog.focus();
      }
    });

    let tab: KeyboardEvent | null = null;
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeRef.current();
        return;
      }
      tab = event.key === "Tab" ? event : null;
    };

    // Bring the focus back only after it leaves: the security check lives in a closed
    // shadow root, so no list of focusable elements could include it.
    const handleFocusIn = (event: FocusEvent) => {
      const backwards = tab?.shiftKey;
      tab = null;
      if (sheet || backwards === undefined || !dialog || dialog.contains(event.target as Node)) return;
      const focusables = getFocusableElements(dialog);
      (backwards ? focusables.at(-1) : focusables[0])?.focus();
    };

    document.addEventListener("keydown", handleDocumentKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleDocumentKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [isOpen, sheet, isDesktop, sheetRef]);

  const goBack = () => {
    // Changing the search is a step inside it: going back returns to the routes already found.
    if (!isDesktop && !sheet && isCurrentSubmission && journeyData) onView("results");
    else onClose();
  };

  const renderOption = (option: JourneyOption) => {
    const isNext = option.id === nextBus?.option.id;
    const bus = firstBuses.get(option.id);
    return (
      <JourneyOptionCard
        key={option.id}
        option={option}
        now={now}
        badges={badgesByOptionId[option.id] ?? []}
        selected={option.id === previewed?.id}
        onPreview={() => handlePreview(option.id)}
        first={isNext}
        bus={isNext || option.id === previewed?.id ? (bus ?? undefined) : undefined}
        quicker={isNext ? worthWaiting(nextBus!, [...firstBuses.values()]) : undefined}
        problem={
          bus?.maybeGone
            ? "Pelo GPS, este ônibus pode já ter passado pela parada."
            : bus?.inTime === false
              ? "Saindo agora, não dá mais tempo de pegar este ônibus."
              : bus?.losesTransfer
                ? "O ônibus está atrasado e você pode perder a troca. Busque de novo."
                : undefined
        }
        originName={lastSubmitted?.origin.name ?? origin?.name}
        destinationName={lastSubmitted?.destination.name ?? destination?.name}
        onSelect={() => onSelect(rawOptions.find(({ id }) => id === option.id)!)}
      />
    );
  };

  const locatingDestination = origin !== null && !isOldHere(origin, now);
  const previewedBus = previewed && firstBuses.get(previewed.id);
  const title = autoLocating
    ? "Achando sua localização…"
    : isLoading
      ? "Buscando rotas…"
      : blocked
        ? "Falta a verificação"
        : journeyError
          ? "A busca não funcionou"
          : !previewed
            ? "Nenhuma rota encontrada"
            : previewed.id === nextBus?.option.id
              ? "Passa primeiro"
              : chosenId
                ? "Rota escolhida"
                : "Rota sugerida";
  const timeSummary =
    effectiveTimeMode === "now" || !effectiveTargetTime
      ? "Sair agora"
      : `${effectiveTimeMode === "arrive" ? "Chegar até" : "Sair às"} ${clockWithDay(effectiveTargetTime, now)}`;

  return (
    <>
      {sheet && (
        <div
          data-map-inset="search"
          className={cn(
            "fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40 flex items-center gap-2",
            !isOpen && "hidden",
          )}
        >
          <button
            type="button"
            onClick={goBack}
            aria-label="Voltar"
            className="glass-bar glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => {
              cancelSearchLocating();
              onView("form");
            }}
            className="glass-bar glass-interactive flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-4 text-left text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 flex-1 leading-tight">
              <span className="sr-only">Mudar a busca. Para </span>
              <span className="block truncate text-sm font-semibold">{destination?.name}</span>
              <span className="block truncate text-xs text-foreground/80">
                {timeSummary}
                {effectiveIncludeBike && " · com bicicleta"}
                {origin && ` · de ${origin.name}`}
              </span>
            </span>
            <Pencil className="h-4 w-4 shrink-0" aria-hidden />
          </button>
        </div>
      )}
      <div
        ref={sheetRef as RefObject<HTMLDivElement | null>}
        role={sheet ? "region" : "dialog"}
        aria-modal={isOpen && !sheet ? "true" : undefined}
        aria-hidden={!isOpen ? "true" : undefined}
        aria-label={sheet ? "Rotas" : undefined}
        aria-labelledby={sheet ? undefined : "journey-title"}
        data-map-inset="sheet"
        tabIndex={-1}
        style={sheet ? sheetStyle : undefined}
        {...sheetHandlers}
        className={cn(
          "z-40 focus:outline-none",
          sheet
            ? JOURNEY_CARD
            : "fixed inset-0 flex flex-col glass-panel-dense text-foreground md:inset-auto md:bottom-4 md:left-[96px] md:top-4 md:w-[360px] lg:w-[400px] md:rounded-[1.75rem]",
          !isOpen && "hidden",
        )}
      >
      {sheet ? (
        <SheetHandle
          collapsed={collapsed}
          onToggle={toggle}
          onKeyDown={handleKeyDown}
          action={
            previewedRaw && !collapsed && (
              <button
                type="button"
                onClick={() => onSelect(previewedRaw)}
                className="glass-interactive min-h-11 rounded-full bg-cta px-4 text-sm font-bold text-cta-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Seguir rota
              </button>
            )
          }
        >
          {collapsed && previewed ? (
            previewedBus ? (
              <TripLine
                line={previewedBus.leg.line ?? "Ônibus"}
                text={previewedBus.at <= now ? "passa agora" : `passa em ${formatDurationMinutes(Math.ceil((previewedBus.at - now) / 60_000))}`}
                source={previewedBus.source}
              />
            ) : (
              <TripLine text={`${formatDurationMinutes(getOptionTravelMinutes(previewed))} · chega às ${localTime(previewed.arrivalAt)}`} />
            )
          ) : (
            <p className="truncate text-base font-semibold tracking-[-0.01em]">{title}</p>
          )}
        </SheetHandle>
      ) : (
        <header className="shrink-0 border-b border-foreground/12 safe-top">
          <div className="flex items-center gap-2 px-3 py-1.5 md:py-2.5">
            <button
              type="button"
              onClick={goBack}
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
      )}

      <div
        ref={contentRef}
        data-sheet-content={sheet ? "" : undefined}
        inert={collapsed}
        className={cn(
          "scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent min-h-0 flex-1 overflow-y-auto overscroll-contain",
          sheet ? "px-2.5 pb-3" : "px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3",
          sheet && currentSnap !== "full" && "touch-none",
        )}
      >
        <div className={sheet ? "hidden" : undefined}>
        <JourneyForm
          origin={origin}
          destination={destination}
          temporalPlanning={temporalPlanning}
          timeMode={effectiveTimeMode}
          targetTime={effectiveTargetTime}
          includeBike={effectiveIncludeBike}
          now={now}
          addressesEnabled={addressesEnabled}
          addressesExplicitlyDisabled={services.data?.addresses === false}
          disconnected={disconnected}
          autoLocating={autoLocating}
          autoLocateError={locateFailure?.message ?? null}
          onRetryLocation={() => locateFailure && locateEnd(locateFailure.end, onPlan)}
          isSubmitting={isDesktop && journeyMutation.isPending}
          waiting={isDesktop && searching}
          automatic={!searched}
          onOriginChange={handleOriginChange}
          onDestinationChange={handleDestinationChange}
          onRecent={handleRecent}
          onSwap={handleSwap}
          onPickOrigin={() => {
            cancelAutoGeo();
            clearAutoGeoError();
            cancelInFlightRequest();
            setLocateFailure(null);
            onPick("origin");
          }}
          onPickDestination={() => {
            cancelInFlightRequest();
            setLocateFailure(null);
            onPick("destination");
          }}
          onTimeChange={handleTimeChange}
          onIncludeBikeChange={handleIncludeBikeChange}
          onSubmit={!isDesktop && searching ? () => onView("results") : onPlan}
        />
        </div>
        {/* It works out of sight. Only a search that waits for it has something to show. */}
        <div className={pending ? undefined : "hidden"}>
          <TurnstileWidget
            key={turnstileRun}
            action="journeys"
            onToken={setTurnstileToken}
            resetKey={turnstileResetKey}
            waiting={pending !== null && !turnstileToken}
            onStatus={handleTurnstileStatus}
          />
        </div>
        {/* Room for a field to reach the top while the keyboard is open. */}
        {!sheet && <div className="h-[45dvh] md:hidden" aria-hidden />}

        <div ref={resultsRef} className="scroll-mt-1" />
        {/* Always here, because screen readers miss a status that arrives with its text. */}
        <p role="status" className="sr-only">
          {isLoading
            ? autoLocating
              ? "Localizando sua origem…"
              : "Buscando rotas…"
            : isCurrentSubmission && journeyData
              ? rawOptions.length === 0
                ? "Nenhuma rota encontrada"
                : `${rawOptions.length === 1 ? "1 rota encontrada" : `${rawOptions.length} rotas encontradas`}${
                    nextBus ? `. Próximo ônibus: linha ${nextBus.leg.line}` : ""
                  }`
              : ""}
        </p>
        <div className={!isDesktop && !sheet ? "hidden" : undefined}>
        {sheet && autoLocating && (
          <button
            type="button"
            onClick={() => {
              if (locatingDestination) handleDestinationChange(null);
              else handleOriginChange(null);
              onView("form");
            }}
            className="glass-interactive mb-3 min-h-11 w-full rounded-full border border-foreground/20 px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {locatingDestination ? "Escolher para onde vou" : "Escolher de onde saio"}
          </button>
        )}
        {isLoading && (
          <div className={cn("space-y-3", !sheet && "mt-4")} aria-hidden="true">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className={cn(CARD_SURFACE, "space-y-3 rounded-[1.25rem] p-4")}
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
              {journeyErrorMessage(journeyError)}
            </p>
            <button type="button" disabled={!canSearch} onClick={handleSearchAgain} className={cn(HINT_BUTTON, "mt-3")}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              <span>Tentar de novo</span>
            </button>
          </div>
        )}
        {!isLoading && isCurrentSubmission && Boolean(journeyError) && isOpen && (
          <NearbyBuses
            origin={lastSubmitted.origin}
            now={now}
            ruledOut={false}
            onRequest={journeyError instanceof HttpError && journeyError.status === 429}
            onOpenStop={onOpenStop}
          />
        )}

        {!isLoading && isCurrentSubmission && journeyData && (
          <div
            data-results
            role="region"
            aria-label="Rotas encontradas"
            tabIndex={-1}
            className={cn("scroll-mt-3 focus:outline-none", !sheet && "mt-4")}
          >
            {now > 0 && now - Date.parse(journeyData.calculatedAt) > 60_000 && (
              <div
                className={cn(
                  CARD_SURFACE,
                  "mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[1.25rem] p-3 text-xs leading-relaxed text-foreground",
                )}
              >
                <p className="min-w-0 flex-[1_1_10rem]">
                  Estas opções foram calculadas às{" "}
                  {localTime(journeyData.calculatedAt)}. Busque novamente antes
                  de sair.
                </p>
                <button type="button" disabled={!canSearch} onClick={handleSearchAgain} className={HINT_BUTTON}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                  <span>Buscar de novo</span>
                </button>
              </div>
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

            {temporalPlanning &&
              (journeyData.arriveBy || lastSubmitted?.page) && (
                <div
                  className={cn(
                    CARD_SURFACE,
                    "mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[1.25rem] px-3 py-2 text-xs",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground/85 tabular-nums">
                    {journeyData.arriveBy && (
                      <span>
                        Chegar até {clockWithDay(journeyData.arriveBy, now)}
                      </span>
                    )}
                    {journeyData.arriveBy && lastSubmitted?.page && (
                      <span aria-hidden>·</span>
                    )}
                    {lastSubmitted?.page && (
                      <span>
                        {lastSubmitted.page.direction === "earlier"
                          ? "Mostrando saídas anteriores"
                          : "Mostrando saídas posteriores"}
                      </span>
                    )}
                  </div>
                  {lastSubmitted?.page && (
                    <button
                      type="button"
                      disabled={!canPaginate}
                      onClick={() => handleRequestPage(null)}
                      className="glass-pill glass-interactive inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-foreground disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      <span>Voltar</span>
                    </button>
                  )}
                </div>
              )}

            {sortedOptions.length === 0 && (
              <div
                className={cn(
                  CARD_SURFACE,
                  "rounded-[1.25rem] p-4 text-sm leading-relaxed text-foreground",
                )}
              >
                {temporalPlanning && lastSubmitted?.page ? (
                  <>
                    <p>
                      {lastSubmitted.page.direction === "earlier"
                        ? "Não há saídas anteriores disponíveis para este trajeto."
                        : "Não há saídas posteriores disponíveis nesta janela."}
                    </p>
                    <button
                      type="button"
                      disabled={!canPaginate}
                      onClick={() => handleRequestPage(null)}
                      className={cn(HINT_BUTTON, "mt-3")}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      <span>Voltar ao horário escolhido</span>
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      {emptyRouteReason(journeyData, effectiveTimeMode === "arrive")}
                      {hint?.departureAt &&
                        ` A próxima sai ${timeWithDay(hint.departureAt, Date.parse(journeyData.calculatedAt))}.`}
                    </p>
                    {hint?.departureAt ? (
                      <button
                        type="button"
                        disabled={!canSearch}
                        onClick={() => handleFollowHint(hint.departureAt!)}
                        className={cn(HINT_BUTTON, "mt-3")}
                      >
                        Ver rotas das {localTime(hint.departureAt)}
                      </button>
                    ) : (
                      <button type="button" disabled={!canSearch} onClick={handleSearchAgain} className={cn(HINT_BUTTON, "mt-3")}>
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                        <span>Buscar de novo</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {sortedOptions.length === 0 && !lastSubmitted?.page && isOpen && (
              <NearbyBuses
                origin={lastSubmitted!.origin}
                now={now}
                ruledOut={rulesOutNearby(journeyData, lastSubmitted!.timeMode === "now")}
                onOpenStop={onOpenStop}
              />
            )}

            {allMissed && (
              <div className={cn(CARD_SURFACE, "mb-3 rounded-[1.25rem] p-4 text-sm leading-relaxed text-foreground")}>
                <p>Não dá mais tempo de pegar os ônibus desta busca. Veja as próximas saídas.</p>
                <button
                  type="button"
                  disabled={!canSearch}
                  onClick={() => (laterCursor ? handleRequestPage(laterCursor) : handleSearchAgain())}
                  className={cn(HINT_BUTTON, "mt-3")}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                  <span>Ver próximas saídas</span>
                </button>
              </div>
            )}

            {nextBus && (
              <section aria-labelledby="next-bus-title">
                <h3 id="next-bus-title" className={cn("mb-2 text-base font-semibold tracking-[-0.01em]", sheet && "sr-only")}>
                  Primeiro ônibus que serve
                </h3>
                <ol>{renderOption(nextBus.option)}</ol>
              </section>
            )}
            {nextBus && otherOptions.length > 0 && (
              <h3 id="other-options-title" className="mb-2 mt-5 text-base font-semibold tracking-[-0.01em]">
                Outras opções
              </h3>
            )}

            {otherOptions.length >= 2 && (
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
                      {value === "fastest" && byArrival ? "Chega antes" : label}
                    </button>
                  );
                })}
              </div>
            )}

            {otherOptions.length > 0 && (
              <ol className="mt-3 space-y-3" aria-labelledby={nextBus ? "other-options-title" : undefined}>
                {otherOptions.map(renderOption)}
              </ol>
            )}

            {allMissed && isOpen && (
              <NearbyBuses origin={lastSubmitted!.origin} now={now} ruledOut={false} onOpenStop={onOpenStop} />
            )}

            {temporalPlanning && hasPagination && (
              <div
                className="mt-3 grid grid-cols-2 gap-2"
                role="group"
                aria-label="Outras faixas de saída"
              >
                <button
                  type="button"
                  disabled={!earlierCursor || !canPaginate}
                  onClick={() => handleRequestPage(earlierCursor)}
                  className={cn(
                    CARD_SURFACE,
                    "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-foreground hover:bg-card/85 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  )}
                >
                  <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
                  <span>Saídas anteriores</span>
                </button>
                <button
                  type="button"
                  disabled={!laterCursor || !canPaginate}
                  onClick={() => handleRequestPage(laterCursor)}
                  className={cn(
                    CARD_SURFACE,
                    "glass-interactive flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-foreground hover:bg-card/85 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  )}
                >
                  <span>Saídas posteriores</span>
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
                </button>
              </div>
            )}

            {journeyData.notices.length > 0 && (
              <div className="mt-3 space-y-1.5 text-xs leading-relaxed text-foreground/80">
                {journeyData.notices.map((notice, index) => (
                  <p key={`${index}:${notice}`}>{notice}</p>
                ))}
              </div>
            )}
          </div>
        )}

        </div>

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
    </>
  );
}
