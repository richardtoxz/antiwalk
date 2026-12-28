"use client";

import { Accessibility } from "lucide-react";
import { getWheelchairBadgeInfo } from "@/lib/transport/accessibility";
import { cn } from "@/lib/utils";

export interface WheelchairBadgeProps {
  wheelchairAccessible?: boolean | null;
}

/**
 * Renders a wheelchair badge when `wheelchairAccessible === true`,
 * "Sem acessibilidade" only when explicitly `false`, and nothing when `null`/`undefined`.
 */
export function WheelchairBadge({ wheelchairAccessible }: WheelchairBadgeProps) {
  const info = getWheelchairBadgeInfo(wheelchairAccessible);
  if (!info) return null;

  if (info.accessible) {
    return (
      <span
        aria-label={info.ariaLabel}
        className="inline-flex items-center gap-1 rounded-full border border-sky-700/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-950 dark:border-sky-300/30 dark:bg-sky-400/15 dark:text-sky-200"
      >
        <Accessibility className="h-3 w-3 shrink-0" aria-hidden />
        <span>{info.label}</span>
      </span>
    );
  }

  return (
    <span
      aria-label={info.ariaLabel}
      className="inline-flex items-center rounded-full border border-border/80 bg-foreground/[0.07] px-2 py-0.5 text-[11px] font-medium text-foreground/80 dark:bg-white/[0.1]"
    >
      {info.label}
    </span>
  );
}

export interface AccessibleOnlyFilterProps {
  active: boolean;
  onToggle: () => void;
}

/** Toggle filter pill for StopBoardPanel shown only when at least one arrival has known accessibility. */
export function AccessibleOnlyFilter({
  active,
  onToggle,
}: AccessibleOnlyFilterProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={cn(
        "glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "bg-foreground text-background shadow-xs"
          : "glass-pill text-foreground",
      )}
    >
      <Accessibility className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>Só acessíveis</span>
    </button>
  );
}
