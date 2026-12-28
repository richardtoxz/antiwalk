export type {
  MetroStationCatalog as MetroStation,
  MetroStationCatalog,
} from "./metro-catalog.ts";

export {
  METRO_STATIONS,
  METRO_STATIONS_MAP,
  METRO_GEOMETRIES,
  getLogicalActiveRoute,
  getPreviousStationCode,
  getMetroLinesGeoJSON,
  getMetroStationsGeoJSON,
} from "./metro-catalog.ts";

export type {
  RawTrainArrival,
  ActiveTrainPosition,
} from "./metro-realtime.ts";

export {
  normalizeMetroRealtime,
  normalizeAllMetroTrainsHttp,
  parseActiveTrains,
  getMetroTrainsGeoJSON,
} from "./metro-realtime.ts";
