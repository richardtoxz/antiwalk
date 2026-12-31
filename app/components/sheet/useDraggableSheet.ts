"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";

export const SNAP_POINTS = {
  peek: 18,
  half: 48,
  full: 70,
} as const;

export type SnapPoint = keyof typeof SNAP_POINTS;

/** The heights a sheet stops at, in dvh, and the least it needs at each of them, in rem. */
export interface SheetLayout {
  points: Record<SnapPoint, number>;
  minHeight: Record<SnapPoint, number>;
  maxHeight: string;
}

const LINE_SHEET: SheetLayout = {
  points: SNAP_POINTS,
  minHeight: { peek: 6.5, half: 6.5, full: 6.5 },
  // Its handle always stays below the search bar and what may be under it, so it can always be lowered.
  maxHeight:
    "min(70dvh, calc(100dvh - max(1rem, env(safe-area-inset-top)) - max(0.75rem, env(safe-area-inset-bottom)) - 9.25rem - var(--trip-bar, 0rem)))",
};

/** The card of a route: down to a single line, or up to the bar at the top. */
export const JOURNEY_SHEET: SheetLayout = {
  points: { peek: 6, half: 32, full: 88 },
  minHeight: { peek: 3.5, half: 16.25, full: 16.25 },
  maxHeight: "calc(100dvh - max(0.75rem, env(safe-area-inset-top)) - 3.75rem - max(0.5rem, env(safe-area-inset-bottom)))",
};

/**
 * Where a sheet really stops, in percent of the screen: on a phone on its side, the least it needs
 * at the middle is already most of the screen.
 */
export function restingPoints({ points, minHeight }: SheetLayout, screenRem: number): SheetLayout["points"] {
  const at = (snap: SnapPoint) => Math.max(points[snap], (minHeight[snap] / Math.max(screenRem, 1)) * 100);
  return { peek: at("peek"), half: at("half"), full: Math.max(at("full"), at("half")) };
}

const screenRem = () => window.innerHeight / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);

/** How far a finger moves before it is a drag and no longer a tap. */
const DRAG_START_PX = 6;

const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";
const SHEET_HEIGHT_TRANSITION = "height 0.28s cubic-bezier(0.32, 0.72, 0, 1), min-height 0.28s cubic-bezier(0.32, 0.72, 0, 1)";

function subscribeDesktop(notify: () => void) {
  const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mq.addEventListener("change", notify);
  return () => mq.removeEventListener("change", notify);
}

function readDesktop() {
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function readDesktopOnServer() {
  return false;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function getSnapPointFromHeight(heightPercent: number, snapPoints: SheetLayout["points"] = SNAP_POINTS): SnapPoint {
  const points = Object.entries(snapPoints) as [SnapPoint, number][];
  let closest: SnapPoint = "peek";
  let minDiff = Infinity;

  for (const [name, value] of points) {
    const diff = Math.abs(heightPercent - value);
    if (diff < minDiff) {
      minDiff = diff;
      closest = name;
    }
  }
  return closest;
}

export function getVelocitySnapPoint(
  currentHeight: number,
  velocity: number,
  points: SheetLayout["points"] = SNAP_POINTS,
  from?: SnapPoint,
): SnapPoint {
  if (Math.abs(velocity) > 0.5) {
    if (velocity > 0) {
      if (currentHeight < points.peek) return "peek";
      if (currentHeight < points.half) return "half";
      // Raised from the bottom, it only covers everything when the finger went most of the way.
      if (from === "peek") return getSnapPointFromHeight(currentHeight, points);
      return "full";
    }

    if (currentHeight > points.half) return "half";
    return "peek";
  }

  return getSnapPointFromHeight(currentHeight, points);
}

/**
 * Whether a drag moves the sheet or scrolls what is in it. Only a sheet that is all the way up
 * scrolls; from the top of its content, pulling down lowers it.
 */
export function dragMovesSheet(
  { dx, dy, inContent, scrollTop }: { dx: number; dy: number; inContent: boolean; scrollTop: number },
  snap: SnapPoint,
): boolean {
  if (Math.abs(dx) > Math.abs(dy)) return false;
  return !inContent || snap !== "full" || (dy > 0 && scrollTop <= 0);
}

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktop, readDesktop, readDesktopOnServer);
}

export function useDraggableSheet({
  isDesktop,
  isMobileDraggable,
  selectionKey,
  floatingCard = null,
  layout = LINE_SHEET,
  onSnap,
}: {
  isDesktop: boolean;
  isMobileDraggable: boolean;
  selectionKey: string;
  floatingCard?: object | string | null;
  layout?: SheetLayout;
  /** Where the sheet is, from when it is on the screen. */
  onSnap?: (snap: SnapPoint) => void;
}) {
  const { points, minHeight, maxHeight } = layout;
  const sheetRef = useRef<HTMLElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const [currentSnap, setCurrentSnap] = useState<SnapPoint>("half");
  const currentSnapRef = useRef<SnapPoint>("half");
  const [rawIsDragging, setRawIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const heightPercentRef = useRef<number>(points.half);

  // A finger down that may still be a tap, a scroll or a swipe to the side.
  const pressRef = useRef<{ id: number; x: number; y: number; scroller: HTMLElement | null } | null>(null);
  const justDraggedRef = useRef(false);
  // More than one sheet reports to the same place: each says where it is as it comes in.
  useEffect(() => {
    if (isMobileDraggable) onSnap?.(currentSnap);
  }, [isMobileDraggable, currentSnap, onSnap]);

  const dragState = useRef({
    startY: 0,
    startHeight: points.half,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });

  const isDragging = isMobileDraggable && rawIsDragging;

  const snapTo = useCallback((snap: SnapPoint) => {
    const targetHeight = points[snap];
    currentSnapRef.current = snap;
    heightPercentRef.current = targetHeight;
    setCurrentSnap(snap);

    const el = sheetRef.current;
    if (el) {
      el.style.transition = prefersReducedMotion() ? "none" : SHEET_HEIGHT_TRANSITION;
      // Ensure the browser starts the CSS height transition from the current dragged height.
      void el.offsetHeight;
      el.style.height = `${targetHeight}dvh`;
    }
    sliderRef.current?.setAttribute("aria-valuenow", String(targetHeight));
  }, [points]);

  /** For a tap: down to its line, and back up. */
  const toggle = useCallback(() => snapTo(currentSnapRef.current === "peek" ? "half" : "peek"), [snapTo]);

  const releasePointerCapture = useCallback(() => {
    const pointerId = activePointerIdRef.current;
    activePointerIdRef.current = null;
    if (pointerId !== null && sheetRef.current) {
      try {
        if (sheetRef.current.hasPointerCapture(pointerId)) {
          sheetRef.current.releasePointerCapture(pointerId);
        }
      } catch {
        // Capture may already be released when the browser cancels the gesture.
      }
    }
  }, []);

  const finishDrag = useCallback(
    (applyVelocity: boolean) => {
      pressRef.current = null;
      releasePointerCapture();
      if (!isDraggingRef.current) return;

      isDraggingRef.current = false;
      setRawIsDragging(false);

      const stops = restingPoints(layout, screenRem());
      const snap = applyVelocity
        ? getVelocitySnapPoint(heightPercentRef.current, dragState.current.velocity, stops, currentSnapRef.current)
        : getSnapPointFromHeight(heightPercentRef.current, stops);
      snapTo(snap);
    },
    [layout, releasePointerCapture, snapTo],
  );

  // Reset drag refs and inline height whenever dragging becomes disabled (e.g. tab switch or desktop resize).
  useEffect(() => {
    if (isMobileDraggable) return;
    const wasDragging = isDraggingRef.current;
    releasePointerCapture();
    isDraggingRef.current = false;
    pressRef.current = null;
    if (sheetRef.current) {
      sheetRef.current.style.height = "";
      sheetRef.current.style.transition = "";
    }
    if (wasDragging) {
      queueMicrotask(() => setRawIsDragging(false));
    }
  }, [isMobileDraggable, releasePointerCapture]);

  useEffect(() => {
    const handleWindowBlur = () => {
      finishDrag(false);
    };
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, [finishDrag]);

  const handlePointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      justDraggedRef.current = false;
      if (!isMobileDraggable || activePointerIdRef.current !== null) return;
      // A second finger is a pinch or a mistake, never a drag.
      if (!e.isPrimary) return void (pressRef.current = null);
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const target = e.target as HTMLElement;
      const scroller = target.closest<HTMLElement>("[data-sheet-content]");
      // With a mouse, a drag over the content selects its text.
      if (!target.closest("[data-drag-handle]") && (!scroller || e.pointerType === "mouse")) return;
      pressRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, scroller };
    },
    [isMobileDraggable],
  );

  const startDrag = useCallback((sheet: HTMLElement, pointerId: number, y: number) => {
    activePointerIdRef.current = pointerId;
    try {
      sheet.setPointerCapture(pointerId);
    } catch {
      // Synthetic events in tests may not support pointer capture.
    }
    isDraggingRef.current = true;
    justDraggedRef.current = true;
    setRawIsDragging(true);
    sheet.style.transition = "none";
    // What is on the screen, which the limits of the sheet may have kept from its stop.
    const startHeight = (sheet.getBoundingClientRect().height / Math.max(window.innerHeight, 1)) * 100;
    heightPercentRef.current = startHeight;
    dragState.current = { startY: y, startHeight, lastY: y, lastTime: Date.now(), velocity: 0 };
  }, []);

  // The browser scrolls or reloads the page with the same gesture, unless told before it begins to.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !isMobileDraggable) return;
    const onTouchMove = (e: TouchEvent) => {
      const press = pressRef.current;
      const touch = e.touches[0];
      const claimed =
        isDraggingRef.current ||
        (press !== null &&
          e.touches.length === 1 &&
          dragMovesSheet(
            {
              dx: touch.clientX - press.x,
              dy: touch.clientY - press.y,
              inContent: press.scroller !== null,
              scrollTop: press.scroller?.scrollTop ?? 0,
            },
            currentSnapRef.current,
          ));
      if (claimed && e.cancelable) e.preventDefault();
    };
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => sheet.removeEventListener("touchmove", onTouchMove);
  }, [isMobileDraggable]);

  const handlePointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    const press = pressRef.current;
    if (press && press.id === e.pointerId) {
      const dx = e.clientX - press.x;
      const dy = e.clientY - press.y;
      if (Math.hypot(dx, dy) < DRAG_START_PX) return;
      pressRef.current = null;
      const inContent = press.scroller !== null;
      if (!dragMovesSheet({ dx, dy, inContent, scrollTop: press.scroller?.scrollTop ?? 0 }, currentSnapRef.current)) return;
      startDrag(e.currentTarget, e.pointerId, press.y);
    }
    if (!isDraggingRef.current || activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();

    const { startY, startHeight, lastY, lastTime } = dragState.current;
    const viewportHeight = Math.max(window.innerHeight, 1);
    const deltaY = startY - e.clientY;
    const deltaPercent = (deltaY / viewportHeight) * 100;

    const sampleTime = Date.now();
    const timeDelta = sampleTime - lastTime;
    if (timeDelta > 0) {
      dragState.current.velocity = (lastY - e.clientY) / timeDelta;
    }

    dragState.current.lastY = e.clientY;
    dragState.current.lastTime = sampleTime;

    const rawHeight = startHeight + deltaPercent;
    let newHeight = Math.max(points.peek, Math.min(points.full, rawHeight));

    if (rawHeight < points.peek) {
      newHeight = Math.max(points.peek * 0.55, points.peek - (points.peek - rawHeight) * 0.2);
    } else if (rawHeight > points.full) {
      newHeight = Math.min(points.full + 4, points.full + (rawHeight - points.full) * 0.2);
    }

    heightPercentRef.current = newHeight;
    if (sheetRef.current) {
      sheetRef.current.style.height = `${newHeight}dvh`;
    }
    sliderRef.current?.setAttribute("aria-valuenow", String(Math.round(newHeight)));
  }, [points, startDrag]);

  const handlePointerUp = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      pressRef.current = null;
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(true);
    },
    [finishDrag],
  );

  const handlePointerCancel = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      pressRef.current = null;
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(false);
    },
    [finishDrag],
  );

  const handleLostPointerCapture = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      // Taking the finger over from the button it started on is not losing it.
      if (e.target !== e.currentTarget || activePointerIdRef.current !== e.pointerId) return;
      finishDrag(false);
    },
    [finishDrag],
  );

  // Letting go of a drag is not a tap on what was under the finger. The keyboard clicks without a pointer.
  const handleClickCapture = useCallback((e: MouseEvent<HTMLElement>) => {
    if (!justDraggedRef.current || e.detail === 0) return;
    justDraggedRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!isMobileDraggable) return;

      const snapOrder: SnapPoint[] = ["peek", "half", "full"];
      const currentIndex = snapOrder.indexOf(currentSnap);

      switch (e.key) {
        case "ArrowUp":
        case "ArrowLeft":
          e.preventDefault();
          if (currentIndex < snapOrder.length - 1) {
            snapTo(snapOrder[currentIndex + 1]);
          }
          break;
        case "ArrowDown":
        case "ArrowRight":
          e.preventDefault();
          if (currentIndex > 0) {
            snapTo(snapOrder[currentIndex - 1]);
          }
          break;
        case "Home":
          e.preventDefault();
          snapTo("full");
          break;
        case "End":
        case "Escape":
          e.preventDefault();
          snapTo("peek");
          break;
      }
    },
    [currentSnap, isMobileDraggable, snapTo],
  );

  // Choosing a new line, station, or stop raises a peeked sheet on phones so details show right away.
  const lastSelectionRef = useRef(selectionKey);
  useEffect(() => {
    if (selectionKey === lastSelectionRef.current) return;
    lastSelectionRef.current = selectionKey;
    if (selectionKey === "||" || isDesktop) return;
    const frame = requestAnimationFrame(() => {
      if (currentSnapRef.current === "peek") {
        snapTo("half");
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [selectionKey, isDesktop, snapTo]);

  // The journey guide and the ride card open over the map. This runs after the effect above.
  const lastCardRef = useRef<typeof floatingCard>(null);
  useEffect(() => {
    if (floatingCard === lastCardRef.current) return;
    // After a reload the card comes first: it waits for the sheet to lower it.
    if (floatingCard && (isDesktop || !isMobileDraggable)) return;
    lastCardRef.current = floatingCard;
    if (!floatingCard) return;
    const frame = requestAnimationFrame(() => snapTo("peek"));
    return () => cancelAnimationFrame(frame);
  }, [floatingCard, isDesktop, isMobileDraggable, snapTo]);

  useEffect(() => {
    if (currentSnap === "full" && isMobileDraggable) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [currentSnap, isMobileDraggable]);

  const sheetStyle: CSSProperties | undefined = isDesktop
    ? undefined
    : isMobileDraggable
      ? {
          height: `${points[currentSnap]}dvh`,
          minHeight: `${minHeight[isDragging ? "peek" : currentSnap]}rem`,
          maxHeight,
          transition: isDragging ? "none" : SHEET_HEIGHT_TRANSITION,
          willChange: "height",
        }
      : { maxHeight };

  return {
    sheetRef,
    sliderRef,
    currentSnap,
    snapHeight: points[currentSnap],
    isDragging,
    sheetStyle,
    snapTo,
    toggle,
    sheetHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerCancel,
      onLostPointerCapture: handleLostPointerCapture,
      onClickCapture: handleClickCapture,
    },
    handleKeyDown,
  };
}
