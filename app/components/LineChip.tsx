import { Bus } from "lucide-react";
import { cn } from "@/lib/utils";

const DEFAULT_BG = "#F5A300";
const DEFAULT_TEXT = "#000000";
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC_COLOR_PATTERN = /^(?:rgba?|hsla?)\(\s*[\d.%+\-,\s/]+\)$/i;

function sanitizeColor(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.toLowerCase() === "transparent") return null;
  if (HEX_COLOR_PATTERN.test(trimmed) || FUNC_COLOR_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function parseRgb(color: string): [number, number, number] | null {
  if (color.startsWith("#")) {
    const hex = color.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return [r, g, b];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return [r, g, b];
    }
    return null;
  }

  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i.exec(
    color,
  );
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ];
  }
  return null;
}

/** Black or white, whichever reads better. The colors the provider pairs often fail the contrast minimum. */
export function contrastingTextColor(backgroundColor: string): string {
  const rgb = parseRgb(backgroundColor);
  if (rgb) {
    const toLinear = (channel: number) => {
      const s = channel / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const [r, g, b] = rgb;
    const luminance =
      0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    return luminance > 0.179 ? "#000000" : "#FFFFFF";
  }

  const hslMatch =
    /^hsla?\(\s*[\d.+-]+(?:deg|rad|grad|turn)?\s*[,\s]\s*[\d.]+%\s*[,\s]\s*([\d.]+)%/i.exec(
      backgroundColor,
    );
  if (hslMatch) {
    return Number(hslMatch[1]) > 55 ? "#000000" : "#FFFFFF";
  }

  return DEFAULT_TEXT;
}

/** A bus line number pill badge in its operator's colors. */
export default function LineChip({
  line,
  color,
  className,
}: {
  line: string;
  color: string | null;
  className?: string;
}) {
  const safeBackground = sanitizeColor(color) ?? DEFAULT_BG;

  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-bold leading-none tracking-tight tabular-nums ring-1 ring-inset ring-black/15 dark:ring-white/20 shadow-xs",
        className,
      )}
      style={{ backgroundColor: safeBackground, color: contrastingTextColor(safeBackground) }}
    >
      <Bus className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="sr-only">Linha </span>
      <span>{line}</span>
    </span>
  );
}
