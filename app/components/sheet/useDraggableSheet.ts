"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

export const SNAP_POINTS = {
  peek: 18,
  half: 48,
  full: 70,
} as const;

export type SnapPoint = keyof typeof SNAP_POINTS;

const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";
const SHEET_HEIGHT_TRANSITION = "height 0.28s cubic-bezier(0.32, 0.72, 0, 1)";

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

function getSnapPointFromHeight(heightPercent: number): SnapPoint {
  const points = Object.entries(SNAP_POINTS) as [SnapPoint, number][];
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

function getVelocitySnapPoint(currentHeight: number, velocity: number): SnapPoint {
  if (Math.abs(velocity) > 0.5) {
    if (velocity > 0) {
      if (currentHeight < SNAP_POINTS.peek) return "peek";
      if (currentHeight < SNAP_POINTS.half) return "half";
      return "full";
    }

    if (currentHeight > SNAP_POINTS.half) return "half";
    return "peek";
  }

  return getSnapPointFromHeight(currentHeight);
}

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktop, readDesktop, readDesktopOnServer);
}

export function useDraggableSheet({
  isDesktop,
  isMobileDraggable,
  selectionKey,
  floatingCard,
}: {
  isDesktop: boolean;
  isMobileDraggable: boolean;
  selectionKey: string;
  floatingCard: object | string | null;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const [currentSnap, setCurrentSnap] = useState<SnapPoint>("half");
  const currentSnapRef = useRef<SnapPoint>("half");
  const [rawIsDragging, setRawIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const heightPercentRef = useRef<number>(SNAP_POINTS.half);

  const dragState = useRef({
    startY: 0,
    startHeight: SNAP_POINTS.half as number,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });

  const isDragging = isMobileDraggable && rawIsDragging;

  const snapTo = useCallback((snap: SnapPoint) => {
    const targetHeight = SNAP_POINTS[snap];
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
  }, []);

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
      releasePointerCapture();
      if (!isDraggingRef.current) return;

      isDraggingRef.current = false;
      setRawIsDragging(false);

      const snap = applyVelocity
        ? getVelocitySnapPoint(heightPercentRef.current, dragState.current.velocity)
        : getSnapPointFromHeight(heightPercentRef.current);
      snapTo(snap);
    },
    [releasePointerCapture, snapTo],
  );

  // Reset drag refs and inline height whenever dragging becomes disabled (e.g. tab switch or desktop resize).
  useEffect(() => {
    if (isMobileDraggable) return;
    const wasDragging = isDraggingRef.current;
    releasePointerCapture();
    isDraggingRef.current = false;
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
      if (!isMobileDraggable) return;
      if ((e.target as HTMLElement).closest("button")) return;
      if (!(e.target as HTMLElement).closest("[data-drag-handle]")) return;
      if (activePointerIdRef.current !== null) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      e.preventDefault();
      activePointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events in tests may not support pointer capture.
      }

      isDraggingRef.current = true;
      setRawIsDragging(true);
      if (sheetRef.current) {
        sheetRef.current.style.transition = "none";
      }
      dragState.current = {
        startY: e.clientY,
        startHeight: heightPercentRef.current,
        lastY: e.clientY,
        lastTime: Date.now(),
        velocity: 0,
      };
    },
    [isMobileDraggable],
  );

  const handlePointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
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
    let newHeight = Math.max(SNAP_POINTS.peek, Math.min(SNAP_POINTS.full, rawHeight));

    if (rawHeight < SNAP_POINTS.peek) {
      newHeight = Math.max(10, SNAP_POINTS.peek - (SNAP_POINTS.peek - rawHeight) * 0.2);
    } else if (rawHeight > SNAP_POINTS.full) {
      newHeight = Math.min(SNAP_POINTS.full + 4, SNAP_POINTS.full + (rawHeight - SNAP_POINTS.full) * 0.2);
    }

    heightPercentRef.current = newHeight;
    if (sheetRef.current) {
      sheetRef.current.style.height = `${newHeight}dvh`;
    }
    sliderRef.current?.setAttribute("aria-valuenow", String(Math.round(newHeight)));
  }, []);

  const handlePointerUp = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(true);
    },
    [finishDrag],
  );

  const handlePointerCancel = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(false);
    },
    [finishDrag],
  );

  const handleLostPointerCapture = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      finishDrag(false);
    },
    [finishDrag],
  );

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
          height: `${SNAP_POINTS[currentSnap]}dvh`,
          minHeight: "104px",
          maxHeight: "min(70dvh, calc(100dvh - 11rem))",
          transition: isDragging ? "none" : SHEET_HEIGHT_TRANSITION,
          willChange: "height",
        }
      : {
          maxHeight: "min(70dvh, calc(100dvh - 11rem))",
        };

  return {
    sheetRef,
    sliderRef,
    currentSnap,
    snapHeight: SNAP_POINTS[currentSnap],
    isDragging,
    sheetStyle,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    handleKeyDown,
  };
}
