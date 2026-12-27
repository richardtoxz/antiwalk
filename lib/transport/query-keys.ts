export const transportQueryKeys = {
  metro: {
    all: ["metro"] as const,
    stations: () => ["metro", "stations"] as const,
    schedule: () => ["metro", "schedule"] as const,
    trains: (stationCode?: string, platform?: string) =>
      ["metro", "trains", stationCode, platform] as const,
  },
  bus: {
    all: ["bus"] as const,
    lines: () => ["bus", "lines"] as const,
    lineRoutes: (line?: string) => ["bus", "line-routes", line] as const,
    route: (routeId?: number) => ["bus", "route", routeId] as const,
    fallbackVehicles: (routeId: number) =>
      ["bus", "fallback-vehicles", routeId] as const,
    arrivals: (routeId: number, stopId: number) =>
      ["bus", "arrivals", routeId, stopId] as const,
  },
  journey: {
    all: ["journey"] as const,
    locationServices: () => ["journey", "location-services"] as const,
    places: (query: string) => ["journey", "places", query] as const,
    options: (request: unknown) => ["journey", "options", request] as const,
  },
  nearby: {
    all: ["nearby"] as const,
    around: (key: readonly [string, string] | null) => ["nearby", key] as const,
  },
} as const;
