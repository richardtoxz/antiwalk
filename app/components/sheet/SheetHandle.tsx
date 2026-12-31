import type { KeyboardEvent, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { JourneyLeg } from "@/lib/transport/journeys";
import { cn } from "@/lib/utils";
import LineChip from "../LineChip";

/** Where the card of a route floats on phones. */
export const JOURNEY_CARD =
  "glass-panel-dense fixed inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] flex flex-col overflow-hidden rounded-[1.75rem] text-foreground motion-reduce:transition-none!";

/** The bus and in how long it passes: all that a lowered card says. */
export function TripLine({ line, text, source }: { line?: string; text: string; source?: JourneyLeg["source"] }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 tabular-nums">
      {line && <LineChip line={line} color={null} />}
      <span className="truncate text-base font-bold">{text}</span>
      {source && (
        <span className="shrink-[99] truncate text-xs font-semibold text-foreground/80">
          {source === "realtime" ? "Ao vivo" : source === "estimated" ? "Estimado" : "Programado"}
        </span>
      )}
    </span>
  );
}

/** The top of a card of a route: drag it, or tap it to lower and raise the card. Only on phones. */
export default function SheetHandle({
  collapsed,
  onToggle,
  onKeyDown,
  action,
  children,
}: {
  collapsed: boolean;
  onToggle: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-drag-handle
      className="relative flex h-14 shrink-0 cursor-grab touch-none select-none items-center gap-1 pl-3.5 pr-1.5 pt-1.5"
    >
      <span aria-hidden className="absolute left-1/2 top-1.5 h-1 w-9 -translate-x-1/2 rounded-full bg-foreground/30" />
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="relative z-10 shrink-0">{action}</div>}
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Mostrar o cartão da rota" : "Recolher o cartão da rota"}
        onClick={onToggle}
        onKeyDown={onKeyDown}
        // The whole row is its target.
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full after:absolute after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronDown className={cn("h-5 w-5", collapsed && "rotate-180")} aria-hidden />
      </button>
    </div>
  );
}
