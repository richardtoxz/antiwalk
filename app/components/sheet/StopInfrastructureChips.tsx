"use client";

import { Armchair, Umbrella } from "lucide-react";
import { useStopInfrastructureQuery } from "@/lib/transport/hooks";
import { getStopInfrastructureChips } from "@/lib/transport/infrastructure";
import { cn } from "@/lib/utils";

export interface StopInfrastructureChipsProps {
  stopId: number;
}

/**
 * Renders shelter and bench chips for a bus stop when explicitly known in OSM.
 * Unknown (null) fields or unavailable API responses render nothing.
 */
export default function StopInfrastructureChips({
  stopId,
}: StopInfrastructureChipsProps) {
  const infra = useStopInfrastructureQuery(stopId);
  const chips = getStopInfrastructureChips(infra);

  if (chips.length === 0) {
    return null;
  }

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      <ul
        aria-label="Estrutura do ponto"
        className="flex flex-wrap items-center gap-1.5"
      >
        {chips.map((chip) => {
          const Icon = chip.kind === "shelter" ? Umbrella : Armchair;
          return (
            <li
              key={chip.kind}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                chip.present
                  ? "border-emerald-700/30 bg-emerald-500/15 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-200"
                  : "border-amber-700/30 bg-amber-500/12 text-amber-950 dark:border-amber-300/30 dark:bg-amber-400/12 dark:text-amber-200",
              )}
            >
              <Icon className="h-3 w-3 shrink-0" aria-hidden />
              <span>{chip.label}</span>
            </li>
          );
        })}
      </ul>
      {infra?.source && (
        <a
          href={infra.source.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Fonte da estrutura do ponto: ${infra.source.attribution}`}
          className="rounded-sm text-[11px] text-foreground/65 underline decoration-foreground/35 underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {infra.source.attribution}
        </a>
      )}
    </div>
  );
}
