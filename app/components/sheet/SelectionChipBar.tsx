"use client";

import { Bus, TrainFront, X } from "lucide-react";
import type { MetroStation } from "@/lib/transport/types";
import { cn } from "@/lib/utils";

export interface SelectionChipBarProps {
  selectedLines: string[];
  focusedLine: string | null;
  selectedStationCode: string | null;
  selectedStation?: MetroStation;
  onSelectFocusedLine: (line: string | null) => void;
  onCloseLine: (line: string) => void;
  onCloseStation: () => void;
}

export default function SelectionChipBar({
  selectedLines,
  focusedLine,
  selectedStationCode,
  selectedStation,
  onSelectFocusedLine,
  onCloseLine,
  onCloseStation,
}: SelectionChipBarProps) {
  if (selectedLines.length === 0 && !selectedStationCode) return null;

  return (
    <div className="mb-4 flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none select-none">
      {selectedStationCode && (
        <span
          className={cn(
            "flex shrink-0 items-center rounded-full border text-sm font-medium",
            focusedLine === null
              ? "border-foreground bg-foreground text-background"
              : "glass-pill text-foreground",
          )}
        >
          <button
            type="button"
            aria-pressed={focusedLine === null}
            onClick={() => onSelectFocusedLine(null)}
            className="flex min-h-11 items-center gap-1.5 pl-3.5 pr-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-l-full"
          >
            <TrainFront className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="max-w-[10rem] truncate">{selectedStation?.nome ?? selectedStationCode}</span>
          </button>
          <button
            type="button"
            onClick={onCloseStation}
            aria-label="Fechar estação"
            className="flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-r-full"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </span>
      )}

      {selectedLines.map((line) => (
        <span
          key={line}
          className={cn(
            "flex shrink-0 items-center rounded-full border text-sm font-semibold",
            focusedLine === line
              ? "border-foreground bg-foreground text-background"
              : "glass-pill text-foreground",
          )}
        >
          <button
            type="button"
            aria-pressed={focusedLine === line}
            onClick={() => onSelectFocusedLine(line)}
            className="flex min-h-11 items-center gap-1.5 pl-3.5 pr-1.5 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-l-full"
          >
            <Bus className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{line}</span>
          </button>
          <button
            type="button"
            onClick={() => onCloseLine(line)}
            aria-label={`Fechar linha ${line}`}
            className="flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-r-full"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
}
