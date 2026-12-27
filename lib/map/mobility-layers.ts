import type * as GeoJSON from "geojson";
import { escapeHtml, isValidLngLat, latLngToLngLat } from "./features.ts";
import type {
  BikeLanesResponse,
  BikeRack,
  BikeStation,
  IntegrationArea,
  SbaPoint,
  TransitTerminal,
} from "../transport/mobility.ts";

export const BIKE_STATIONS_SOURCE_ID = "mobility-bike-stations-source";
export const BIKE_STATIONS_LAYER_ID = "mobility-bike-stations-layer";
export const BIKE_STATIONS_LABEL_LAYER_ID = "mobility-bike-stations-label-layer";

export const BIKE_RACKS_SOURCE_ID = "mobility-bike-racks-source";
export const BIKE_RACKS_LAYER_ID = "mobility-bike-racks-layer";

export const BIKE_LANES_SOURCE_ID = "mobility-bike-lanes-source";
export const BIKE_LANES_LAYER_ID = "mobility-bike-lanes-layer";

export const SBA_POINTS_SOURCE_ID = "mobility-sba-source";
export const SBA_POINTS_LAYER_ID = "mobility-sba-layer";

export const TERMINALS_SOURCE_ID = "mobility-terminals-source";
export const TERMINALS_LAYER_ID = "mobility-terminals-layer";
export const TERMINALS_LABEL_LAYER_ID = "mobility-terminals-label-layer";

export const INTEGRATION_AREAS_SOURCE_ID = "mobility-integration-areas-source";
export const INTEGRATION_AREAS_FILL_LAYER_ID = "mobility-integration-areas-fill-layer";
export const INTEGRATION_AREAS_LINE_LAYER_ID = "mobility-integration-areas-line-layer";

export type BikeAvailabilityState = "empty" | "low" | "good" | "inactive";

function toNonNegativeInt(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed);
}

function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value === "true" || value === "1";
  if (typeof value === "number") return value !== 0;
  return false;
}

function isValidPosition(pos: unknown): pos is [number, number] {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lng = pos[0];
  const lat = pos[1];
  return (
    typeof lng === "number" &&
    typeof lat === "number" &&
    isValidLngLat(lat, lng)
  );
}

function sanitizePolygonRings(
  rings: unknown
): GeoJSON.Position[][] | null {
  if (!Array.isArray(rings) || rings.length === 0) return null;
  const cleanRings: GeoJSON.Position[][] = [];
  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    if (!Array.isArray(ring) || ring.length < 4) {
      if (i === 0) return null;
      continue;
    }
    if (!ring.every(isValidPosition)) {
      if (i === 0) return null;
      continue;
    }
    cleanRings.push(ring.map((pos) => [pos[0], pos[1]]));
  }
  return cleanRings.length > 0 ? cleanRings : null;
}

export function computeBikeAvailabilityState(
  station: Pick<BikeStation, "isInstalled" | "isRenting" | "bikesAvailable">
): BikeAvailabilityState {
  if (!station.isInstalled || !station.isRenting) return "inactive";
  const bikes = toNonNegativeInt(station.bikesAvailable);
  if (bikes <= 0) return "empty";
  if (bikes <= 2) return "low";
  return "good";
}

export function createBikeStationsGeoJSON(
  stations: readonly BikeStation[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  for (const station of stations) {
    if (!isValidLngLat(station.lat, station.lng)) continue;
    const bikesAvailable = toNonNegativeInt(station.bikesAvailable);
    const electricBikesAvailable = toNonNegativeInt(station.electricBikesAvailable);
    const mechanicalBikesAvailable = toNonNegativeInt(
      station.mechanicalBikesAvailable
    );
    const docksAvailable = toNonNegativeInt(station.docksAvailable);
    const capacity =
      typeof station.capacity === "number" &&
      Number.isFinite(station.capacity) &&
      station.capacity > 0
        ? Math.round(station.capacity)
        : null;

    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: latLngToLngLat(station.lat, station.lng),
      },
      properties: {
        id: station.id,
        stationId: station.stationId,
        name: station.name,
        shortName: station.shortName ?? null,
        address: station.address ?? "",
        capacity,
        isChargingStation: Boolean(station.isChargingStation),
        bikesAvailable,
        electricBikesAvailable,
        mechanicalBikesAvailable,
        docksAvailable,
        isInstalled: Boolean(station.isInstalled),
        isRenting: Boolean(station.isRenting),
        isReturning: Boolean(station.isReturning),
        lastReported: station.lastReported ?? null,
        availabilityState: computeBikeAvailabilityState({
          isInstalled: Boolean(station.isInstalled),
          isRenting: Boolean(station.isRenting),
          bikesAvailable,
        }),
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function createBikeRacksGeoJSON(
  racks: readonly BikeRack[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  for (const rack of racks) {
    if (!isValidLngLat(rack.lat, rack.lng)) continue;
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: latLngToLngLat(rack.lat, rack.lng),
      },
      properties: {
        id: rack.id,
        name: rack.name,
        code: rack.code ?? null,
        sequencial: rack.sequencial ?? null,
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function createSbaPointsGeoJSON(
  points: readonly SbaPoint[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  for (const point of points) {
    if (!isValidLngLat(point.lat, point.lng)) continue;
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: latLngToLngLat(point.lat, point.lng),
      },
      properties: {
        id: point.id,
        name: point.name,
        sellsCard: Boolean(point.sellsCard),
        issuesCard: Boolean(point.issuesCard),
        sequencial: point.sequencial ?? null,
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function createTerminalsGeoJSON(
  terminals: readonly TransitTerminal[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  for (const terminal of terminals) {
    if (!isValidLngLat(terminal.lat, terminal.lng)) continue;
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: latLngToLngLat(terminal.lat, terminal.lng),
      },
      properties: {
        id: terminal.id,
        name: terminal.name,
        code: terminal.code ?? null,
        stationType: terminal.stationType ?? null,
        typeLabel: terminal.typeLabel ?? "Terminal",
        sequencial: terminal.sequencial ?? null,
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function createIntegrationAreasGeoJSON(
  areas: readonly IntegrationArea[]
): GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  const features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] = [];

  for (const area of areas) {
    if (!isValidLngLat(area.lat, area.lng)) continue;
    const geometry = area.geometry;
    if (!geometry || typeof geometry !== "object") continue;

    if (geometry.type === "Polygon") {
      const cleanCoords = sanitizePolygonRings(geometry.coordinates);
      if (!cleanCoords) continue;
      features.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: cleanCoords,
        },
        properties: {
          id: area.id,
          name: area.name,
          modal: area.modal ?? null,
          sequencial: area.sequencial ?? null,
        },
      });
    } else if (geometry.type === "MultiPolygon") {
      if (!Array.isArray(geometry.coordinates)) continue;
      const cleanPolygons: GeoJSON.Position[][][] = [];
      for (const poly of geometry.coordinates) {
        const cleanCoords = sanitizePolygonRings(poly);
        if (cleanCoords) cleanPolygons.push(cleanCoords);
      }
      if (cleanPolygons.length === 0) continue;
      features.push({
        type: "Feature",
        geometry: {
          type: "MultiPolygon",
          coordinates: cleanPolygons,
        },
        properties: {
          id: area.id,
          name: area.name,
          modal: area.modal ?? null,
          sequencial: area.sequencial ?? null,
        },
      });
    }
  }

  return { type: "FeatureCollection", features };
}

export function sanitizeBikeLanesGeoJSON(
  response: Pick<BikeLanesResponse, "features"> | null | undefined
): GeoJSON.FeatureCollection<GeoJSON.LineString | GeoJSON.MultiLineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString | GeoJSON.MultiLineString>[] = [];
  if (!response || !Array.isArray(response.features)) {
    return { type: "FeatureCollection", features };
  }

  for (const feature of response.features) {
    if (!feature?.geometry) continue;
    const props = feature.properties ?? {
      id: "",
      name: "",
      typology: null,
      roadType: null,
      region: null,
      lengthKm: null,
    };

    if (feature.geometry.type === "LineString") {
      const coords = Array.isArray(feature.geometry.coordinates)
        ? feature.geometry.coordinates
            .filter(isValidPosition)
            .map((pos) => [pos[0], pos[1]] as [number, number])
        : [];
      if (coords.length < 2) continue;
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: coords },
        properties: { ...props },
      });
    } else if (feature.geometry.type === "MultiLineString") {
      const lines = Array.isArray(feature.geometry.coordinates)
        ? feature.geometry.coordinates
            .map((line) =>
              Array.isArray(line)
                ? line
                    .filter(isValidPosition)
                    .map((pos) => [pos[0], pos[1]] as [number, number])
                : []
            )
            .filter((line) => line.length >= 2)
        : [];
      if (lines.length === 0) continue;
      features.push({
        type: "Feature",
        geometry: { type: "MultiLineString", coordinates: lines },
        properties: { ...props },
      });
    }
  }

  return { type: "FeatureCollection", features };
}

export interface BikeStationPopupProps {
  name?: unknown;
  address?: unknown;
  bikesAvailable?: unknown;
  electricBikesAvailable?: unknown;
  mechanicalBikesAvailable?: unknown;
  docksAvailable?: unknown;
  capacity?: unknown;
  isInstalled?: unknown;
  isRenting?: unknown;
  isReturning?: unknown;
  isChargingStation?: unknown;
  availabilityState?: unknown;
}

export function buildBikeStationPopup(props: BikeStationPopupProps): string {
  const name = escapeHtml(
    typeof props.name === "string" && props.name.trim()
      ? props.name.trim()
      : "Estação Bike Brasília"
  );
  const address =
    typeof props.address === "string" && props.address.trim()
      ? escapeHtml(props.address.trim())
      : "";

  const bikes = toNonNegativeInt(props.bikesAvailable);
  const electric = toNonNegativeInt(props.electricBikesAvailable);
  const mechanical =
    props.mechanicalBikesAvailable !== undefined &&
    props.mechanicalBikesAvailable !== null
      ? toNonNegativeInt(props.mechanicalBikesAvailable)
      : Math.max(0, bikes - electric);
  const docks = toNonNegativeInt(props.docksAvailable);
  const capacity =
    props.capacity !== undefined &&
    props.capacity !== null &&
    Number.isFinite(Number(props.capacity)) &&
    Number(props.capacity) > 0
      ? Math.round(Number(props.capacity))
      : null;

  const isActive =
    props.availabilityState !== "inactive" &&
    (props.isInstalled === undefined ? true : toBoolean(props.isInstalled)) &&
    (props.isRenting === undefined ? true : toBoolean(props.isRenting));
  const isCharging = toBoolean(props.isChargingStation);

  const statusBadge = isActive
    ? '<span class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-950 dark:bg-emerald-400/20 dark:text-emerald-200"><span class="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true"></span>Ativa</span>'
    : '<span class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12"><span class="h-1.5 w-1.5 rounded-full bg-foreground/45" aria-hidden="true"></span>Inativa</span>';

  const electricRow =
    electric > 0
      ? `<div class="flex items-center justify-between gap-2 text-amber-950 dark:text-amber-200"><span class="font-semibold">⚡ Elétricas</span><span class="font-bold tabular-nums">${electric}</span></div>`
      : `<div class="flex items-center justify-between gap-2 text-foreground/70"><span>⚡ Elétricas</span><span class="tabular-nums">0</span></div>`;

  const docksLabel = capacity ? `${docks} / ${capacity}` : `${docks}`;

  return `<div class="min-w-[228px] max-w-[272px] p-1 text-foreground">
    <div class="flex items-start justify-between gap-2 pr-7">
      <div class="min-w-0">
        <div class="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Bike Brasília</div>
        <div class="mt-0.5 text-sm font-bold leading-snug">${name}</div>
      </div>
      ${statusBadge}
    </div>
    ${address ? `<div class="mt-1 text-xs leading-snug text-foreground/75">${address}</div>` : ""}
    <div class="mt-2.5 space-y-1.5 rounded-xl bg-foreground/[0.06] px-2.5 py-2 text-xs dark:bg-white/[0.08]">
      <div class="flex items-center justify-between gap-2">
        <span class="text-foreground/75">Bikes comuns</span>
        <span class="font-bold tabular-nums text-foreground">${mechanical}</span>
      </div>
      ${electricRow}
      <div class="flex items-center justify-between gap-2 border-t border-border/50 pt-1.5">
        <span class="text-foreground/75">Vagas livres</span>
        <span class="font-bold tabular-nums text-foreground">${docksLabel}</span>
      </div>
    </div>
    ${isCharging ? '<div class="mt-1.5 text-[11px] font-medium text-foreground/75">Estação equipada com recarga para elétricas.</div>' : ""}
  </div>`;
}

export interface SbaPopupProps {
  name?: unknown;
  sellsCard?: unknown;
  issuesCard?: unknown;
}

export function buildSbaPopup(props: SbaPopupProps): string {
  const name = escapeHtml(
    typeof props.name === "string" && props.name.trim()
      ? props.name.trim()
      : "Posto SBA"
  );
  const issuesCard = toBoolean(props.issuesCard);
  const sellsCard = toBoolean(props.sellsCard);

  const badges: string[] = [];
  if (issuesCard) {
    badges.push(
      '<span class="inline-flex items-center rounded-full bg-blue-500/18 px-2.5 py-0.5 text-[11px] font-semibold text-blue-950 dark:bg-blue-400/20 dark:text-blue-200">Emite Cartão Mobilidade</span>'
    );
  }
  if (sellsCard) {
    badges.push(
      '<span class="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-semibold text-foreground dark:bg-white/12">Recarga / Venda</span>'
    );
  }
  if (badges.length === 0) {
    badges.push(
      '<span class="inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/12">Consulte serviços no local</span>'
    );
  }

  return `<div class="min-w-[216px] max-w-[264px] p-1 text-foreground">
    <div class="pr-7">
      <div class="text-[11px] font-semibold uppercase tracking-wide text-blue-800 dark:text-blue-300">Posto Cartão Mobilidade (SBA)</div>
      <div class="mt-0.5 text-sm font-bold leading-snug">${name}</div>
    </div>
    <div class="mt-2.5 flex flex-wrap gap-1.5">${badges.join("")}</div>
  </div>`;
}

export interface TerminalPopupProps {
  name?: unknown;
  stationType?: unknown;
  typeLabel?: unknown;
  code?: unknown;
}

export function buildTerminalPopup(props: TerminalPopupProps): string {
  const name = escapeHtml(
    typeof props.name === "string" && props.name.trim()
      ? props.name.trim()
      : "Terminal de transporte"
  );
  const stationType =
    typeof props.stationType === "string" ? props.stationType.trim().toUpperCase() : "";
  const rawTypeLabel =
    typeof props.typeLabel === "string" && props.typeLabel.trim()
      ? props.typeLabel.trim()
      : "";

  const badgeText =
    stationType === "B"
      ? "BRT"
      : stationType === "R"
        ? "Rodoviário"
        : stationType === "M"
          ? "Metrô"
          : rawTypeLabel || "Terminal";

  const code =
    typeof props.code === "string" && props.code.trim()
      ? escapeHtml(props.code.trim())
      : "";

  return `<div class="min-w-[216px] max-w-[264px] p-1 text-foreground">
    <div class="flex items-start justify-between gap-2 pr-7">
      <div class="min-w-0">
        <div class="text-[11px] font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-300">Terminal de integração</div>
        <div class="mt-0.5 text-sm font-bold leading-snug">${name}</div>
      </div>
      <span class="inline-flex shrink-0 items-center rounded-full bg-indigo-500/18 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-950 dark:bg-indigo-400/20 dark:text-indigo-200">${escapeHtml(badgeText)}</span>
    </div>
    ${code ? `<div class="mt-2 text-xs text-foreground/75">Código: <span class="font-semibold text-foreground tabular-nums">${code}</span></div>` : ""}
  </div>`;
}

export interface BikeRackPopupProps {
  name?: unknown;
  code?: unknown;
}

export function buildBikeRackPopup(props: BikeRackPopupProps): string {
  const name = escapeHtml(
    typeof props.name === "string" && props.name.trim()
      ? props.name.trim()
      : "Bicicletário público"
  );
  const code =
    typeof props.code === "string" && props.code.trim()
      ? escapeHtml(props.code.trim())
      : "";

  return `<div class="min-w-[208px] max-w-[256px] p-1 text-foreground">
    <div class="pr-7">
      <div class="text-[11px] font-semibold uppercase tracking-wide text-teal-800 dark:text-teal-300">Bicicletário (DFTrans)</div>
      <div class="mt-0.5 text-sm font-bold leading-snug">${name}</div>
    </div>
    ${code ? `<div class="mt-2 text-xs text-foreground/75">Código: <span class="font-semibold text-foreground tabular-nums">${code}</span></div>` : ""}
  </div>`;
}

export interface BikeLanePopupProps {
  name?: unknown;
  typology?: unknown;
  roadType?: unknown;
  region?: unknown;
  lengthKm?: unknown;
}

export function buildBikeLanePopup(props: BikeLanePopupProps): string {
  const name = escapeHtml(
    typeof props.name === "string" && props.name.trim()
      ? props.name.trim()
      : "Trecho cicloviário"
  );
  const typology =
    typeof props.typology === "string" && props.typology.trim()
      ? escapeHtml(props.typology.trim())
      : "";
  const region =
    typeof props.region === "string" && props.region.trim()
      ? escapeHtml(props.region.trim())
      : "";
  const roadType =
    typeof props.roadType === "string" && props.roadType.trim()
      ? escapeHtml(props.roadType.trim())
      : "";

  const parsedLength = Number(props.lengthKm);
  const lengthLabel =
    props.lengthKm !== null &&
    props.lengthKm !== undefined &&
    props.lengthKm !== "" &&
    Number.isFinite(parsedLength) &&
    parsedLength > 0
      ? `${parsedLength.toFixed(parsedLength >= 10 ? 1 : 2).replace(".", ",")} km`
      : "";

  const details: string[] = [];
  if (typology) {
    details.push(
      `<div class="flex items-center justify-between gap-3"><span class="text-foreground/75">Tipologia</span><span class="font-semibold text-right text-foreground">${typology}</span></div>`
    );
  }
  if (lengthLabel) {
    details.push(
      `<div class="flex items-center justify-between gap-3"><span class="text-foreground/75">Extensão</span><span class="font-semibold tabular-nums text-foreground">${escapeHtml(lengthLabel)}</span></div>`
    );
  }
  if (region) {
    details.push(
      `<div class="flex items-center justify-between gap-3"><span class="text-foreground/75">RA</span><span class="font-semibold text-right text-foreground">${region}</span></div>`
    );
  }
  if (roadType) {
    details.push(
      `<div class="flex items-center justify-between gap-3"><span class="text-foreground/75">Via</span><span class="font-semibold text-right text-foreground">${roadType}</span></div>`
    );
  }

  return `<div class="min-w-[216px] max-w-[268px] p-1 text-foreground">
    <div class="pr-7">
      <div class="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Ciclovia (IDE-DF)</div>
      <div class="mt-0.5 text-sm font-bold leading-snug">${name}</div>
    </div>
    ${details.length > 0 ? `<div class="mt-2.5 space-y-1 rounded-xl bg-foreground/[0.06] px-2.5 py-2 text-xs dark:bg-white/[0.08]">${details.join("")}</div>` : ""}
  </div>`;
}
