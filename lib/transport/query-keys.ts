export const transportQueryKeys = {
  metro: {
    all: ["metro"] as const,
    stations: () => ["metro", "stations"] as const,
    schedule: () => ["metro", "schedule"] as const,
    trains: (stationCode?: string, platform?: string) =>
      ["metro", "trains", stationCode, platform] as const,
    allTrains: () => ["metro", "trains", "all"] as const,
  },
  bus: {
    all: ["bus"] as const,
    lines: () => ["bus", "lines"] as const,
    lineNames: () => ["bus", "line-names"] as const,
    lineRoutes: (line?: string) => ["bus", "line-routes", line] as const,
    route: (routeId?: number) => ["bus", "route", routeId] as const,
    fallbackVehicles: (routeId: number) =>
      ["bus", "fallback-vehicles", routeId] as const,
    arrivals: (routeId: number, stopId: number) =>
      ["bus", "arrivals", routeId, stopId] as const,
    crowding: (vehicleId: string) => ["bus", "crowding", vehicleId] as const,
    stopInfrastructure: (stopId: number) => ["bus", "stop-infrastructure", stopId] as const,
    timetable: (routeId: number, date: string, stopId: number | null) =>
      ["bus", "timetable", routeId, date, stopId] as const,
    stopTimetable: (stopId: number, date: string) => ["bus", "stop-timetable", stopId, date] as const,
    reliability: (routeId: number, tripId?: string | number) =>
      ["bus", "reliability", routeId, tripId ?? null] as const,
  },
  journey: {
    all: ["journey"] as const,
    locationServices: () => ["journey", "location-services"] as const,
    status: () => ["journey", "status"] as const,
    places: (query: string) => ["journey", "places", query] as const,
    options: (request: unknown) => ["journey", "options", request] as const,
  },
  nearby: {
    all: ["nearby"] as const,
    around: (key: readonly [string, string] | null, kindsKey?: string) =>
      ["nearby", key, kindsKey ?? "bus,metro"] as const,
  },
  alerts: () => ["alerts"] as const,
  mobility: {
    all: ["mobility"] as const,
    bikeStations: (filter?: string) =>
      ["mobility", "bike-stations", filter ?? "all"] as const,
    bikeRacks: () => ["mobility", "bike-racks"] as const,
    bikeLanes: (bbox?: string) =>
      ["mobility", "bike-lanes", bbox ?? "all"] as const,
    sbaPoints: (issuanceOnly?: boolean) =>
      ["mobility", "sba-points", issuanceOnly ? "issuance" : "all"] as const,
    terminals: (includeMetro?: boolean) =>
      ["mobility", "terminals", includeMetro ? "with-metro" : "no-metro"] as const,
    integrationAreas: () => ["mobility", "integration-areas"] as const,
    pois: (category?: string) =>
      ["mobility", "pois", category ?? "all"] as const,
  },
} as const;
