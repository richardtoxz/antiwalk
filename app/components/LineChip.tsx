import { Bus } from "lucide-react";
import { cn } from "@/lib/utils";

/** A bus line number pill badge in its operator's colors. */
export default function LineChip({
  line,
  color,
  textColor,
  className,
}: {
  line: string;
  color: string | null;
  textColor: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-bold leading-none tracking-tight tabular-nums ring-1 ring-inset ring-black/10 dark:ring-white/15 shadow-xs",
        className
      )}
      style={{ backgroundColor: color ?? "#F5A300", color: textColor ?? "#000000" }}
    >
      <Bus className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{line}</span>
    </span>
  );
}
