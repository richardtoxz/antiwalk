import { fetchJson } from "./http.ts";
import { METRO_STATIONS_MAP } from "./metro-catalog.ts";

export type ServiceAlertKind =
  | "interruption"
  | "schedule_change"
  | "platform_status"
  | "advisory"
  | (string & {});

export type ServiceAlertSourceStatus =
  | "disabled"
  | "unavailable"
  | "stale"
  | "available";

export interface ServiceAlertTarget {
  routeId?: number;
  line?: string;
  stationCode?: string;
  stopId?: number;
  platform?: string;
}

export interface ServiceAlert {
  id: string;
  source: string;
  kind: ServiceAlertKind;
  title: string;
  description: string;
  targets: ServiceAlertTarget[];
  url?: string;
  startAt?: string;
  endAt?: string;
}

export interface ServiceAlertSources {
  external: ServiceAlertSourceStatus;
  metro: ServiceAlertSourceStatus;
  observedPlatforms: number;
}

export interface ServiceAlertsResponse {
  alerts: ServiceAlert[];
  total: number;
  sources: ServiceAlertSources;
}

export interface ServiceAlertQueryFilters {
  line?: string;
  routeId?: number;
  stationCode?: string;
  stopId?: number;
}

export type ServiceAlertTone = "critical" | "warning" | "info";

export interface FormattedServiceAlert {
  id: string;
  kind: ServiceAlertKind;
  tone: ServiceAlertTone;
  badgeLabel: string;
  title: string;
  description: string;
  url?: string;
  source: string;
}

export type StationNameLookup = Record<
  string,
  string | { nome?: string; name?: string } | undefined
>;

const VALID_SOURCE_STATUSES = new Set<ServiceAlertSourceStatus>([
  "disabled",
  "unavailable",
  "stale",
  "available",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function parseNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePlatform(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  return parseNonEmptyString(value);
}

function parseValidTimestamp(value: unknown): string | undefined {
  const raw = parseNonEmptyString(value);
  if (!raw) return undefined;
  return Number.isFinite(Date.parse(raw)) ? raw : undefined;
}

export function parseSafeHttpUrl(value: unknown): string | undefined {
  const raw = parseNonEmptyString(value);
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseTarget(raw: unknown): ServiceAlertTarget | null {
  if (!isPlainObject(raw)) return null;

  const routeId = parsePositiveInt(raw.routeId);
  const line = parseNonEmptyString(raw.line);
  const stationCode = parseNonEmptyString(raw.stationCode);
  const stopId = parsePositiveInt(raw.stopId);
  const platform = parsePlatform(raw.platform);

  if (
    routeId === undefined &&
    line === undefined &&
    stationCode === undefined &&
    stopId === undefined &&
    platform === undefined
  ) {
    return null;
  }

  return {
    ...(routeId !== undefined ? { routeId } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(stationCode !== undefined ? { stationCode } : {}),
    ...(stopId !== undefined ? { stopId } : {}),
    ...(platform !== undefined ? { platform } : {}),
  };
}

function parseSourceStatus(value: unknown): ServiceAlertSourceStatus {
  return typeof value === "string" &&
    VALID_SOURCE_STATUSES.has(value as ServiceAlertSourceStatus)
    ? (value as ServiceAlertSourceStatus)
    : "unavailable";
}

function parseAlert(raw: unknown): ServiceAlert | null {
  if (!isPlainObject(raw)) return null;

  const id = parseNonEmptyString(raw.id);
  if (!id) return null;

  const title = parseNonEmptyString(raw.title) ?? "";
  const description = parseNonEmptyString(raw.description) ?? "";
  if (!title && !description) return null;

  const source = parseNonEmptyString(raw.source) ?? "";
  const rawKind = parseNonEmptyString(raw.kind);
  const kind: ServiceAlertKind = rawKind ? rawKind.toLowerCase() : "advisory";

  const targets: ServiceAlertTarget[] = [];
  if (Array.isArray(raw.targets)) {
    for (const item of raw.targets) {
      const target = parseTarget(item);
      if (target) targets.push(target);
    }
  }

  const url = parseSafeHttpUrl(raw.url);
  const startAt = parseValidTimestamp(raw.startAt);
  const endAt = parseValidTimestamp(raw.endAt);

  return {
    id,
    source,
    kind,
    title: title || description,
    description: title ? description : "",
    targets,
    ...(url !== undefined ? { url } : {}),
    ...(startAt !== undefined ? { startAt } : {}),
    ...(endAt !== undefined ? { endAt } : {}),
  };
}

export function parseServiceAlertsPayload(
  raw: unknown,
): ServiceAlertsResponse | null {
  if (!isPlainObject(raw) || !Array.isArray(raw.alerts)) {
    return null;
  }

  const seen = new Set<string>();
  const alerts: ServiceAlert[] = [];
  for (const item of raw.alerts) {
    const parsed = parseAlert(item);
    if (!parsed || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    alerts.push(parsed);
  }

  const rawSources = isPlainObject(raw.sources) ? raw.sources : null;
  const observedPlatforms =
    rawSources &&
    typeof rawSources.observedPlatforms === "number" &&
    Number.isFinite(rawSources.observedPlatforms) &&
    rawSources.observedPlatforms >= 0
      ? Math.floor(rawSources.observedPlatforms)
      : 0;

  const total =
    typeof raw.total === "number" &&
    Number.isSafeInteger(raw.total) &&
    raw.total >= 0
      ? raw.total
      : alerts.length;

  return {
    alerts,
    total,
    sources: {
      external: parseSourceStatus(rawSources?.external),
      metro: parseSourceStatus(rawSources?.metro),
      observedPlatforms,
    },
  };
}

export function parseServiceAlertsWsMessage(
  raw: unknown,
): ServiceAlertsResponse | null {
  if (!isPlainObject(raw) || raw.topic !== "service:alerts") {
    return null;
  }
  return parseServiceAlertsPayload(raw.data);
}

export async function getServiceAlerts(
  filters?: ServiceAlertQueryFilters,
  signal?: AbortSignal,
): Promise<ServiceAlertsResponse> {
  const params = new URLSearchParams();
  if (filters?.line && filters.line.trim()) {
    params.set("line", filters.line.trim());
  }
  if (
    typeof filters?.routeId === "number" &&
    Number.isSafeInteger(filters.routeId) &&
    filters.routeId > 0
  ) {
    params.set("routeId", String(filters.routeId));
  }
  if (filters?.stationCode && filters.stationCode.trim()) {
    params.set("stationCode", filters.stationCode.trim());
  }
  if (
    typeof filters?.stopId === "number" &&
    Number.isSafeInteger(filters.stopId) &&
    filters.stopId > 0
  ) {
    params.set("stopId", String(filters.stopId));
  }

  const qs = params.toString();
  const raw = await fetchJson<unknown>(qs ? `/alerts?${qs}` : "/alerts", {
    signal,
    timeoutMs: 15_000,
  });

  return (
    parseServiceAlertsPayload(raw) ?? {
      alerts: [],
      total: 0,
      sources: {
        external: "unavailable",
        metro: "unavailable",
        observedPlatforms: 0,
      },
    }
  );
}

function alertKindPriority(kind: ServiceAlertKind): number {
  switch (kind) {
    case "interruption":
      return 0;
    case "schedule_change":
      return 1;
    case "advisory":
      return 2;
    case "platform_status":
      return 4;
    default:
      return 3;
  }
}

function sortByPriority(alerts: ServiceAlert[]): ServiceAlert[] {
  return alerts.sort(
    (a, b) => alertKindPriority(a.kind) - alertKindPriority(b.kind),
  );
}

/**
 * Network-wide alerts shown as a dismissible banner over the map:
 * - Never includes `platform_status` (platform telemetry issues belong inside station view only).
 * - Includes `interruption`, `schedule_change`, or any alert with no targets.
 */
export function isNetworkWideAlert(alert: ServiceAlert): boolean {
  if (alert.kind === "platform_status") return false;
  if (alert.kind === "interruption" || alert.kind === "schedule_change") {
    return true;
  }
  return alert.targets.length === 0;
}

export function filterNetworkWideAlerts(
  alerts: readonly ServiceAlert[],
  dismissedIds: readonly string[] = [],
): ServiceAlert[] {
  const dismissed = new Set(dismissedIds);
  const matching = alerts.filter(
    (alert) => isNetworkWideAlert(alert) && !dismissed.has(alert.id),
  );
  return sortByPriority(matching);
}

function isMetroSource(source: string): boolean {
  const normalized = source
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return normalized.includes("metro");
}

function isMetroLineTarget(line: string | undefined): boolean {
  if (!line) return false;
  const normalized = line
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  return normalized === "metro" || normalized === "metro-df";
}

export function filterStationAlerts(
  alerts: readonly ServiceAlert[],
  stationCode: string | null | undefined,
): ServiceAlert[] {
  const normalizedCode = stationCode?.trim().toUpperCase();
  if (!normalizedCode) return [];

  const matching = alerts.filter((alert) => {
    if (alert.targets.length === 0) {
      return isMetroSource(alert.source);
    }
    return alert.targets.some((target) => {
      if (target.stationCode) {
        return target.stationCode.trim().toUpperCase() === normalizedCode;
      }
      // Metro-wide alert targeted to line:"metro" without a specific stationCode.
      return isMetroLineTarget(target.line);
    });
  });

  return sortByPriority(matching);
}

export function filterBusLineAlerts(
  alerts: readonly ServiceAlert[],
  focus: { line?: string | null; routeId?: number | null },
): ServiceAlert[] {
  const normalizedLine = focus.line?.trim().toLowerCase() || "";
  const validRouteId =
    typeof focus.routeId === "number" &&
    Number.isSafeInteger(focus.routeId) &&
    focus.routeId > 0
      ? focus.routeId
      : undefined;

  if (!normalizedLine && validRouteId === undefined) return [];

  const matching = alerts.filter((alert) =>
    alert.targets.some((target) => {
      if (validRouteId !== undefined && target.routeId === validRouteId) {
        return true;
      }
      if (
        normalizedLine &&
        target.line &&
        !isMetroLineTarget(target.line) &&
        target.line.trim().toLowerCase() === normalizedLine
      ) {
        return true;
      }
      return false;
    }),
  );

  return sortByPriority(matching);
}

export function resolveMetroStationName(
  stationCode: string,
  stationNames?: StationNameLookup,
): string | null {
  const code = stationCode.trim().toUpperCase();
  if (!code) return null;

  if (stationNames) {
    const entry = Object.hasOwn(stationNames, code)
      ? stationNames[code]
      : Object.hasOwn(stationNames, stationCode)
        ? stationNames[stationCode]
        : undefined;
    if (typeof entry === "string" && entry.trim()) {
      return entry.trim();
    }
    if (entry && typeof entry === "object") {
      if (typeof entry.nome === "string" && entry.nome.trim()) {
        return entry.nome.trim();
      }
      if (typeof entry.name === "string" && entry.name.trim()) {
        return entry.name.trim();
      }
    }
  }

  if (Object.hasOwn(METRO_STATIONS_MAP, code)) {
    return METRO_STATIONS_MAP[code].name;
  }
  return null;
}

function withEstacaoPrefix(name: string): string {
  return /^esta[çc][ãa]o\b/i.test(name) ? name : `Estação ${name}`;
}

function stripEstacaoPrefix(name: string): string {
  return name.replace(/^esta[çc][ãa]o\s+/i, "").trim();
}

/**
 * Replaces Metrô-DF station codes (e.g. "em SAM") in alert text with readable station names
 * (e.g. "na Estação Terminal Samambaia") in a single pass without double-replacing.
 */
export function replaceStationCodesInText(
  text: string,
  targetStationCodes: readonly string[] = [],
  stationNames?: StationNameLookup,
): string {
  if (!text) return text;

  const knownCodes = new Set<string>();
  for (const rawCode of targetStationCodes) {
    const code = rawCode.trim().toUpperCase();
    if (code) knownCodes.add(code);
  }

  const pattern =
    /(?<![\p{L}\p{N}])([Ee][Mm]\s+)?([A-Z0-9]{2,4})(?![\p{L}\p{N}])/gu;

  return text.replace(
    pattern,
    (match, emPrefix: string | undefined, code: string, offset: number) => {
      const isTargetCode = knownCodes.has(code);
      const isAlphaCatalogCode =
        /^[A-Z]{3}$/.test(code) && Object.hasOwn(METRO_STATIONS_MAP, code);

      if (!isTargetCode && !(emPrefix && isAlphaCatalogCode)) {
        return match;
      }

      const resolved = resolveMetroStationName(code, stationNames);
      if (!resolved) return match;

      // Avoid double-replacing when the full station name (e.g. "102 Sul") is already present.
      const shortName = stripEstacaoPrefix(resolved);
      const codeOffset = offset + (emPrefix?.length ?? 0);
      if (
        shortName.length > code.length &&
        text.slice(codeOffset, codeOffset + shortName.length).toLowerCase() ===
          shortName.toLowerCase()
      ) {
        return match;
      }

      const label = withEstacaoPrefix(resolved);
      return emPrefix ? `na ${label}` : label;
    },
  );
}

function isRawTelemetryPlaceholder(description: string): boolean {
  const normalized = description
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.!?\s]+/g, " ")
    .trim();
  return (
    normalized.length === 0 ||
    normalized === "ponto nao instalado" ||
    normalized === "ponto nao instalado no momento"
  );
}

function formatPlatformTelemetryDescription(alert: ServiceAlert): string {
  const platforms: string[] = [];
  const seen = new Set<string>();
  for (const target of alert.targets) {
    if (target.platform && !seen.has(target.platform)) {
      seen.add(target.platform);
      platforms.push(target.platform);
    }
  }

  let platformPhrase: string;
  if (platforms.length === 1) {
    platformPhrase = `da plataforma ${platforms[0]}`;
  } else if (platforms.length === 2) {
    platformPhrase = `das plataformas ${platforms[0]} e ${platforms[1]}`;
  } else if (platforms.length > 2) {
    platformPhrase = `das plataformas ${platforms.slice(0, -1).join(", ")} e ${platforms[platforms.length - 1]}`;
  } else {
    platformPhrase = "desta plataforma";
  }

  const base = `Apenas a previsão ao vivo ${platformPhrase} está indisponível — isso não indica estação fechada.`;
  const rawDescription = alert.description.trim();
  if (!isRawTelemetryPlaceholder(rawDescription)) {
    return `${base} ${rawDescription}`;
  }
  return base;
}

export function formatServiceAlert(
  alert: ServiceAlert,
  stationNames?: StationNameLookup,
): FormattedServiceAlert {
  const stationCodes = alert.targets
    .map((target) => target.stationCode)
    .filter((code): code is string => Boolean(code));

  const title = replaceStationCodesInText(
    alert.title,
    stationCodes,
    stationNames,
  );

  if (alert.kind === "platform_status") {
    return {
      id: alert.id,
      kind: alert.kind,
      tone: "info",
      badgeLabel: "Painel ao vivo",
      title,
      description: formatPlatformTelemetryDescription(alert),
      ...(alert.url ? { url: alert.url } : {}),
      source: alert.source,
    };
  }

  const description = replaceStationCodesInText(
    alert.description,
    stationCodes,
    stationNames,
  );

  if (alert.kind === "interruption") {
    return {
      id: alert.id,
      kind: alert.kind,
      tone: "critical",
      badgeLabel: "Interrupção",
      title,
      description,
      ...(alert.url ? { url: alert.url } : {}),
      source: alert.source,
    };
  }

  if (alert.kind === "schedule_change") {
    return {
      id: alert.id,
      kind: alert.kind,
      tone: "warning",
      badgeLabel: "Horário alterado",
      title,
      description,
      ...(alert.url ? { url: alert.url } : {}),
      source: alert.source,
    };
  }

  return {
    id: alert.id,
    kind: alert.kind,
    tone: "info",
    badgeLabel: "Aviso",
    title,
    description,
    ...(alert.url ? { url: alert.url } : {}),
    source: alert.source,
  };
}

// Guarded localStorage persistence for dismissed alert IDs, compatible with useSyncExternalStore.
export const DISMISSED_ALERTS_STORAGE_KEY = "antiwalk-dismissed-alerts";
const MAX_DISMISSED_ALERT_IDS = 100;
const DISMISSED_EVENT = `alerts:${DISMISSED_ALERTS_STORAGE_KEY}`;
const EMPTY_DISMISSED: string[] = [];

function sanitizeDismissedIds(items: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
    if (clean.length >= MAX_DISMISSED_ALERT_IDS) break;
  }
  return clean;
}

let dismissedCache: { raw: string | null; list: string[] } = {
  raw: null,
  list: EMPTY_DISMISSED,
};
let dismissedMemoryFallback: string[] | null = null;

export function readDismissedAlertIds(): string[] {
  if (dismissedMemoryFallback !== null) return dismissedMemoryFallback;

  let raw: string | null;
  try {
    raw = localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY);
  } catch {
    return dismissedCache.list;
  }

  if (raw === dismissedCache.raw) return dismissedCache.list;

  let list: string[] = EMPTY_DISMISSED;
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) {
      const sanitized = sanitizeDismissedIds(parsed);
      list = sanitized.length > 0 ? sanitized : EMPTY_DISMISSED;
    }
  } catch {
    list = EMPTY_DISMISSED;
  }

  dismissedCache = { raw, list };
  return list;
}

export function readDismissedAlertIdsOnServer(): string[] {
  return EMPTY_DISMISSED;
}

export function dismissAlertId(id: string): boolean {
  const trimmed = typeof id === "string" ? id.trim() : "";
  if (!trimmed) return false;

  const current = readDismissedAlertIds();
  if (current.includes(trimmed)) {
    return dismissedMemoryFallback === null;
  }

  const next = sanitizeDismissedIds([trimmed, ...current]);
  const stableNext = next.length > 0 ? next : EMPTY_DISMISSED;
  const serialized = JSON.stringify(stableNext);
  let persisted = false;

  try {
    localStorage.setItem(DISMISSED_ALERTS_STORAGE_KEY, serialized);
    dismissedMemoryFallback = null;
    dismissedCache = { raw: serialized, list: stableNext };
    persisted = true;
  } catch {
    dismissedMemoryFallback = stableNext;
    dismissedCache = { raw: null, list: stableNext };
    persisted = false;
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(DISMISSED_EVENT));
  }
  return persisted;
}

export function subscribeDismissedAlerts(notify: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== DISMISSED_ALERTS_STORAGE_KEY) {
      return;
    }
    dismissedMemoryFallback = null;
    notify();
  };
  window.addEventListener(DISMISSED_EVENT, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(DISMISSED_EVENT, notify);
    window.removeEventListener("storage", onStorage);
  };
}

export function resetDismissedAlertsForTests(): void {
  dismissedCache = { raw: null, list: EMPTY_DISMISSED };
  dismissedMemoryFallback = null;
}
