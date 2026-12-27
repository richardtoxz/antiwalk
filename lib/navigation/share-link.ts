// What a link opens: a bus line (with its direction) or a metro station.
// Kept in the query string so the app stays a single page and old links keep working.

export type LinkTarget =
  | { line: string; direction?: number; station?: never }
  | { station: string; line?: never; direction?: never }
  | { line?: never; direction?: never; station?: never };

const LINE_PATTERN = /^[0-9A-Za-z.]{1,10}$/;
const STATION_PATTERN = /^[0-9A-Za-z]{2,4}$/;

function normalizeLine(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  return LINE_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeStation(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().toUpperCase() ?? "";
  return STATION_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeDirection(raw: string | number | null | undefined): 0 | 1 | undefined {
  if (raw === 0 || raw === 1) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "0") return 0;
    if (trimmed === "1") return 1;
  }
  return undefined;
}

export function readLinkTarget(search: string): LinkTarget {
  const params = new URLSearchParams(search);
  const line = normalizeLine(params.get("linha"));
  if (line) {
    const direction = normalizeDirection(params.get("sentido"));
    return direction !== undefined ? { line, direction } : { line };
  }

  const station = normalizeStation(params.get("estacao"));
  if (station) {
    return { station };
  }

  return {};
}

/** Query string for the current view, or an empty string for the home view. */
export function writeLinkTarget(target: LinkTarget): string {
  const params = new URLSearchParams();
  const line = normalizeLine(target.line);
  if (line) {
    params.set("linha", line);
    const direction = normalizeDirection(target.direction);
    if (direction === 1) params.set("sentido", "1");
  } else {
    const station = normalizeStation(target.station);
    if (station) {
      params.set("estacao", station);
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}
