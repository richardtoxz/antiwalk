"use client";

import type { KeyboardEvent } from "react";
import { Bookmark, Compass, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type NavTab = "explore" | "saved" | "settings";

export interface BottomNavProps {
  activeTab: NavTab;
  onChangeTab: (tab: NavTab) => void;
  favoritesCount?: number;
}

const TABS: { id: NavTab; label: string; Icon: LucideIcon }[] = [
  { id: "explore", label: "Explorar", Icon: Compass },
  { id: "saved", label: "Salvos", Icon: Bookmark },
  { id: "settings", label: "Configurações", Icon: SlidersHorizontal },
];

export default function BottomNav({
  activeTab,
  onChangeTab,
  favoritesCount = 0,
}: BottomNavProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = TABS.findIndex((tab) => tab.id === activeTab);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    onChangeTab(nextTab.id);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons[nextIndex]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Navegação principal"
      onKeyDown={handleKeyDown}
      className={cn(
        "glass-dock fixed z-30 grid grid-cols-3 gap-1 p-1.5",
        "bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 w-[calc(100%-1.5rem)] max-w-[360px] -translate-x-1/2 rounded-[1.75rem]",
        "md:inset-y-0 md:bottom-0 md:left-0 md:top-0 md:flex md:w-[80px] md:max-w-none md:translate-x-0 md:flex-col md:items-stretch md:justify-start md:gap-2 md:rounded-none md:border-y-0 md:border-l-0 md:px-1.5 md:py-4"
      )}
    >
      {TABS.map(({ id, label, Icon }) => {
        const selected = activeTab === id;
        const showBadge = id === "saved" && favoritesCount > 0;

        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={showBadge ? `${label} (${favoritesCount})` : undefined}
            onClick={() => onChangeTab(id)}
            className={cn(
              "glass-interactive relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-[1.35rem] px-1.5 py-1.5 text-[11px] leading-tight md:min-h-16 md:w-full md:gap-1.5 md:rounded-2xl md:px-1 md:py-2.5",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "bg-white/80 font-semibold text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] ring-1 ring-foreground/10 dark:bg-white/16 dark:text-foreground dark:shadow-[0_2px_12px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.2)] dark:ring-white/18"
                : "font-medium text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground dark:text-foreground/80 dark:hover:bg-white/[0.08]"
            )}
          >
            <span className="relative inline-flex items-center justify-center">
              <Icon className="h-[18px] w-[18px] shrink-0 md:h-5 md:w-5" strokeWidth={selected ? 2.25 : 1.9} aria-hidden />
              {showBadge && (
                <span
                  aria-hidden
                  className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cta px-1 text-[10px] font-bold leading-none tabular-nums text-cta-foreground shadow-sm"
                >
                  {favoritesCount > 99 ? "99+" : favoritesCount}
                </span>
              )}
            </span>
            <span className="max-w-full truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
