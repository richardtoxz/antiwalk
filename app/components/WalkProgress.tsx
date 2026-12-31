import { MapPin } from "lucide-react";
import { formatDistanceMeters } from "@/lib/navigation/journey-fare";
import { WALK_ARRIVED_METERS } from "@/lib/navigation/walk-progress";
import { cn } from "@/lib/utils";

function Leg({ back }: { back?: boolean }) {
  return (
    <g className={cn("walker-limb", back && "walker-limb-back")} style={{ transformOrigin: "16px 21px" }} opacity={back ? 0.55 : 1}>
      <path d="M16 21v7" />
      <g className={cn("walker-shin", back && "walker-shin-back")} style={{ transformOrigin: "16px 28px" }}>
        <path d="M16 28v7h2.5" />
      </g>
    </g>
  );
}

function Arm({ back }: { back?: boolean }) {
  // Each arm swings with the leg of the other side.
  return (
    <g className={cn("walker-limb", !back && "walker-limb-back")} style={{ transformOrigin: "16px 12px" }} opacity={back ? 0.55 : 1}>
      <path d="M16 12v5.5l3 3.5" />
    </g>
  );
}

function Walker() {
  return (
    <svg viewBox="0 0 32 37" className="walker h-10 w-[2.15rem]" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <g className="walker-body">
        <Arm back />
        <Leg back />
        <circle cx="17" cy="5" r="3.6" fill="currentColor" stroke="none" />
        <path d="M16.5 11.5 16 21" strokeWidth="4" />
        <Leg />
        <Arm />
      </g>
    </svg>
  );
}

/** Someone walking towards the end of a walk, with the distance written over the path. */
export default function WalkProgress({
  meters,
  total,
  remaining,
  slim = false,
  className,
}: {
  meters: number;
  total: number;
  /** The distance is what is left from where the passenger is, not only the length of the walk. */
  remaining: boolean;
  /** In a single row, for the card over the map. */
  slim?: boolean;
  className?: string;
}) {
  const arrived = remaining && meters <= WALK_ARRIVED_METERS;
  const done = total > 0 ? Math.min(1, Math.max(0, 1 - meters / total)) : 0;
  const distance = meters < 1000 ? `${Math.round(meters)} ${Math.round(meters) === 1 ? "metro" : "metros"}` : formatDistanceMeters(meters);
  const path = (
    <div className="flex min-w-0 flex-1 items-end gap-1.5" aria-hidden>
      <div className={cn("relative min-w-0 flex-1 border-b-2 border-dashed border-foreground/35", slim ? "h-9" : "h-10")}>
        <div
          className="absolute bottom-0 transition-[left] duration-700 motion-reduce:transition-none"
          style={{ left: `calc((100% - 2.15rem) * ${done})` }}
        >
          <Walker />
        </div>
      </div>
      <MapPin className="h-6 w-6 shrink-0" />
    </div>
  );
  const text = arrived ? "Você chegou!" : remaining ? `${distance} faltando` : `${distance} a pé`;
  if (slim) {
    return (
      <div data-walk-progress className={cn("flex items-center gap-3", className)}>
        {path}
        <p className="shrink-0 text-sm font-bold tabular-nums">{text}</p>
      </div>
    );
  }
  return (
    <div data-walk-progress className={cn("rounded-2xl bg-foreground/[0.06] px-3 pb-2.5 pt-2", className)}>
      <p className="text-center text-sm font-bold tabular-nums">
        {text}
      </p>
      {path}
    </div>
  );
}
