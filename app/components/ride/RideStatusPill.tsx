import { cn } from "@/lib/utils";

export const RIDE_PRIMARY_BUTTON =
  "glass-interactive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";

export const RIDE_SECONDARY_BUTTON =
  "glass-interactive flex min-h-11 items-center justify-center gap-2 rounded-xl border border-foreground/18 bg-background/60 px-3.5 text-sm font-semibold text-foreground hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";

export const RIDE_DANGER_BUTTON =
  "glass-interactive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-destructive px-4 text-sm font-semibold text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";

export const RIDE_ICON_BUTTON =
  "glass-interactive touch-target -mr-1.5 -mt-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/75 hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export interface RideStatusPillProps {
  active: boolean;
  label?: string;
  size?: "sm" | "md";
  className?: string;
}

export default function RideStatusPill({
  active,
  label,
  size = "sm",
  className,
}: RideStatusPillProps) {
  const text = label ?? (active ? "Ao vivo" : "Encerrada");
  const padding = size === "md" ? "px-2.5 py-1" : "px-2.5 py-0.5";

  if (active) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cta/25 text-xs font-semibold text-foreground",
          padding,
          className,
        )}
      >
        <span className="relative flex h-2 w-2" aria-hidden>
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta opacity-75 motion-reduce:hidden" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-cta" />
        </span>
        {text}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.08] text-xs font-medium text-foreground/80 dark:bg-white/12",
        padding,
        className,
      )}
    >
      <span
        className="h-1.5 w-1.5 rounded-full bg-foreground/50"
        aria-hidden
      />
      {text}
    </span>
  );
}
