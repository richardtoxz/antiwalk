"use client";

import { useId, type ReactNode } from "react";
import { CalendarClock, ChevronDown } from "lucide-react";
import type { timetableDays } from "@/lib/transport/timetable";
import { cn } from "@/lib/utils";

/** Card that opens to the times of a day, with the day to choose at the top. */
export default function TimetableCard({
  title,
  summary,
  open,
  onToggle,
  days,
  date,
  onPickDate,
  children,
}: {
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  days: ReturnType<typeof timetableDays>;
  date: string;
  onPickDate: (date: string) => void;
  children: ReactNode;
}) {
  const contentId = useId();
  return (
    <section aria-label={title} className="glass-card mt-3 rounded-[1.25rem]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onClick={onToggle}
        className="glass-interactive flex min-h-14 w-full items-center gap-3 rounded-[1.25rem] px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CalendarClock className="h-5 w-5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-xs tabular-nums text-foreground/80">{summary}</span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div id={contentId} className="px-3.5 pb-3.5">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dia">
            {days.map((day) => (
              <button
                key={day.date}
                type="button"
                aria-pressed={day.date === date}
                onClick={() => onPickDate(day.date)}
                className={cn(
                  "glass-interactive inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  day.date === date ? "bg-foreground text-background shadow-xs" : "glass-pill text-foreground",
                )}
              >
                {day.label}
              </button>
            ))}
          </div>
          {children}
        </div>
      )}
    </section>
  );
}

export function TimetableNote({ data }: { data?: { holiday?: boolean; unconfirmed: boolean } }) {
  return (
    <p className="mt-2 text-xs text-foreground/75">
      {data?.holiday
        ? "Feriado: os ônibus seguem a tabela de domingo."
        : "Horários programados. Podem mudar em feriados."}
      {data?.unconfirmed && " Parte das viagens tem calendário especial e não aparece aqui."}
    </p>
  );
}
