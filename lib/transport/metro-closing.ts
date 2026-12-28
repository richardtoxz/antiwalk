// Pure Metrô-DF closing-soon calculation in America/Sao_Paulo timezone.
import type { MetroScheduleEntry } from "./types.ts";

export type MetroClosingStatus =
  | "unavailable"
  | "paralyzed"
  | "closed"
  | "open"
  | "closing-soon";

export interface MetroClosingEvaluation {
  status: MetroClosingStatus;
  minutesLeft: number | null;
  closesAt: string | null;
  label: string | null;
}

const CLOSING_SOON_WINDOW_MINUTES = 60;
const MINUTES_PER_DAY = 24 * 60;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

const saoPauloClockFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function parseClockTime(raw: unknown): { minutes: number; formatted: string } | null {
  if (typeof raw !== "string") return null;
  const match = TIME_RE.exec(raw.trim());
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] !== undefined ? Number(match[3]) : 0;

  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || !Number.isInteger(seconds)) {
    return null;
  }
  if (seconds < 0 || seconds > 59 || minutes < 0 || minutes > 59) return null;
  if (hours === 24 && minutes === 0 && seconds === 0) {
    return { minutes: 0, formatted: "00:00" };
  }
  if (hours < 0 || hours > 23) return null;

  const formatted = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  return { minutes: hours * 60 + minutes, formatted };
}

function getSaoPauloMinutesOfDay(nowMs: number): number | null {
  if (!Number.isFinite(nowMs)) return null;
  const parts = saoPauloClockFormatter.formatToParts(new Date(nowMs));
  let hour = NaN;
  let minute = NaN;
  let second = 0;

  for (const part of parts) {
    if (part.type === "hour") hour = Number(part.value);
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
  }

  if (!Number.isFinite(hour) || !Number.isFinite(minute) || !Number.isFinite(second)) {
    return null;
  }
  const normalizedHour = hour === 24 ? 0 : hour;
  return normalizedHour * 60 + minute + second / 60;
}

export function evaluateMetroClosing(
  schedule: Pick<MetroScheduleEntry, "ds_hora_inicio" | "ds_hora_fim" | "st_paralisado"> | null | undefined,
  nowMs: number,
): MetroClosingEvaluation {
  if (!schedule || typeof schedule !== "object") {
    return { status: "unavailable", minutesLeft: null, closesAt: null, label: null };
  }

  if (schedule.st_paralisado === "s") {
    return { status: "paralyzed", minutesLeft: null, closesAt: null, label: null };
  }

  const start = parseClockTime(schedule.ds_hora_inicio);
  const end = parseClockTime(schedule.ds_hora_fim);
  const nowMinutes = getSaoPauloMinutesOfDay(nowMs);

  if (!start || !end || nowMinutes === null || start.minutes === end.minutes) {
    return { status: "unavailable", minutesLeft: null, closesAt: null, label: null };
  }

  let minutesRemainingFloat: number | null = null;

  if (end.minutes > start.minutes) {
    // Standard same-day schedule (e.g., 05:30 to 23:30).
    if (nowMinutes >= start.minutes && nowMinutes < end.minutes) {
      minutesRemainingFloat = end.minutes - nowMinutes;
    }
  } else {
    // Post-midnight closing schedule (e.g., 05:30 to 00:30).
    if (nowMinutes >= start.minutes) {
      minutesRemainingFloat = MINUTES_PER_DAY - nowMinutes + end.minutes;
    } else if (nowMinutes < end.minutes) {
      minutesRemainingFloat = end.minutes - nowMinutes;
    }
  }

  if (minutesRemainingFloat === null || minutesRemainingFloat <= 0) {
    return {
      status: "closed",
      minutesLeft: null,
      closesAt: end.formatted,
      label: null,
    };
  }

  const minutesLeft = Math.max(1, Math.ceil(minutesRemainingFloat));

  if (minutesLeft <= CLOSING_SOON_WINDOW_MINUTES) {
    return {
      status: "closing-soon",
      minutesLeft,
      closesAt: end.formatted,
      label: `Últimos trens — fecha em ${minutesLeft} min (às ${end.formatted})`,
    };
  }

  return {
    status: "open",
    minutesLeft,
    closesAt: end.formatted,
    label: null,
  };
}
