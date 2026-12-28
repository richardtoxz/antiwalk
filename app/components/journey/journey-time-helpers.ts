export const MAX_DEPARTURE_FUTURE_MS = 7 * 24 * 60 * 60 * 1000;
export const MIN_DEPARTURE_PAST_GRACE_MS = 60 * 1000;
export const METRO_REALTIME_HORIZON_MS = 180_000;

export type JourneyTimeMode = "now" | "depart" | "arrive";

export const DEPART_TIME_PRESETS = [
  { id: "15m", label: "+15 min" },
  { id: "30m", label: "+30 min" },
  { id: "1h", label: "+1 h" },
  { id: "tomorrow-8", label: "Amanhã 08:00" },
] as const;

export const ARRIVE_TIME_PRESETS = [
  { id: "30m", label: "+30 min" },
  { id: "1h", label: "+1 h" },
  { id: "2h", label: "+2 h" },
  { id: "tomorrow-8", label: "Amanhã 08:00" },
] as const;

export type JourneyTimePresetId =
  | (typeof DEPART_TIME_PRESETS)[number]["id"]
  | (typeof ARRIVE_TIME_PRESETS)[number]["id"];

export type MetroScheduleNoticeKind =
  | "none"
  | "legacy-bus-only"
  | "estimated-metro";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** A time with its day when it is not today, in Brasília: "amanhã às 04:27". */
export function timeWithDay(timestamp: string, nowMs: number): string {
  // Brasília has been at UTC-3 all year since 2019.
  const local = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString();
  const moment = local(Date.parse(timestamp));
  const date = moment.slice(0, 10);
  const day =
    date === local(nowMs).slice(0, 10)
      ? ""
      : date === local(nowMs + 86_400_000).slice(0, 10)
        ? "amanhã "
        : `${date.slice(8)}/${date.slice(5, 7)} `;
  return `${day}às ${moment.slice(11, 16)}`;
}

export function toLocalDateTimeValue(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function parseLocalDateTimeValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}

export function computeJourneyTimePresetMs(
  preset: JourneyTimePresetId,
  nowMs: number,
): number {
  const effectiveNow = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  const roundedBase = Math.ceil(effectiveNow / 60_000) * 60_000;
  switch (preset) {
    case "15m":
      return roundedBase + 15 * 60_000;
    case "30m":
      return roundedBase + 30 * 60_000;
    case "1h":
      return roundedBase + 60 * 60_000;
    case "2h":
      return roundedBase + 120 * 60_000;
    case "tomorrow-8": {
      const tomorrow = new Date(effectiveNow);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(8, 0, 0, 0);
      return tomorrow.getTime();
    }
  }
}

export function isDepartureWithinBackendWindow(
  departureAt: string | null,
  nowMs: number,
): boolean {
  if (departureAt === null) return true;
  const parsed = Date.parse(departureAt);
  if (!Number.isFinite(parsed)) return false;
  if (!Number.isFinite(nowMs) || nowMs <= 0) return true;
  return (
    parsed >= nowMs - MIN_DEPARTURE_PAST_GRACE_MS &&
    parsed <= nowMs + MAX_DEPARTURE_FUTURE_MS
  );
}

export function isJourneyTimeWithinBackendWindow(
  mode: JourneyTimeMode,
  targetTime: string | null,
  nowMs: number,
): boolean {
  if (mode === "now") return true;
  if (targetTime === null) return false;
  return isDepartureWithinBackendWindow(targetTime, nowMs);
}

export function isFutureBeyondMetroRealtime(
  targetTime: string | null,
  nowMs: number,
): boolean {
  if (targetTime === null) return false;
  const parsed = Date.parse(targetTime);
  if (!Number.isFinite(parsed) || !Number.isFinite(nowMs) || nowMs <= 0) {
    return false;
  }
  return parsed - nowMs > METRO_REALTIME_HORIZON_MS;
}

export function getMetroScheduleNoticeKind(
  mode: JourneyTimeMode,
  targetTime: string | null,
  nowMs: number,
  temporalPlanning: boolean,
): MetroScheduleNoticeKind {
  if (mode === "now") return "none";
  if (!isJourneyTimeWithinBackendWindow(mode, targetTime, nowMs)) return "none";
  if (!temporalPlanning) {
    return isFutureBeyondMetroRealtime(targetTime, nowMs)
      ? "legacy-bus-only"
      : "none";
  }
  if (mode === "arrive" || isFutureBeyondMetroRealtime(targetTime, nowMs)) {
    return "estimated-metro";
  }
  return "none";
}
