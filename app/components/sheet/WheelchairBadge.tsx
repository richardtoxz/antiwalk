import { Accessibility } from "lucide-react";
import { wheelchairLabel } from "@/lib/transport/quality";

/** Says whether the vehicle takes a wheelchair. Shows nothing when that is unknown. */
export function WheelchairBadge({ accessible }: { accessible: boolean | null | undefined }) {
  const label = wheelchairLabel(accessible);
  if (!label) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-medium text-foreground/85 dark:bg-white/12">
      {accessible && <Accessibility className="h-3 w-3 shrink-0" aria-hidden />}
      {label}
    </span>
  );
}
