import { Clock } from "lucide-react";
import type { JourneyLeg } from "@/lib/transport/journeys";

/** Whether the time of a bus comes from recent GPS, from GPS that got old or from the timetable. */
export default function SourceBadge({ source }: { source: JourneyLeg["source"] }) {
  return source === "realtime" ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-cta px-2 py-0.5 text-[11px] font-bold text-cta-foreground">
      <span className="relative flex h-2 w-2" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta-foreground opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-cta-foreground" />
      </span>
      <span>Ao vivo</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-foreground/[0.07] px-2 py-0.5 text-[11px] font-semibold text-foreground/80 dark:bg-white/[0.09]">
      <Clock className="h-3 w-3 shrink-0" aria-hidden />
      <span>{source === "estimated" ? "Estimado" : "Programado"}</span>
    </span>
  );
}
