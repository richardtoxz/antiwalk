"use client";

import { MapPin } from "lucide-react";
import type { MetroStation } from "@/lib/transport/types";

/** Street entrances mapped by OpenStreetMap and the services of the station. */
export default function MetroStationAccess({
  station: { entrances = [], services = [] },
  onFocusLocation,
}: {
  station: MetroStation;
  onFocusLocation?: (lat: number, lng: number) => void;
}) {
  if (!entrances.length && !services.length) return null;
  const count = entrances.length;
  const accessible = entrances.filter((entrance) => entrance.wheelchair === "yes").length;
  const mean = (axis: "lat" | "lng") => entrances.reduce((sum, entrance) => sum + entrance[axis], 0) / count;

  return (
    <section className="glass-card mt-5 rounded-[1.25rem] p-3.5" aria-label="Acessos e serviços">
      {count > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{count === 1 ? "1 acesso" : `${count} acessos`}</h3>
            {accessible > 0 && (
              <p className="text-xs text-foreground/75">
                {accessible === 1 ? "1 acessível para cadeirantes" : `${accessible} acessíveis para cadeirantes`}
              </p>
            )}
          </div>
          {onFocusLocation && (
            <button
              type="button"
              onClick={() => onFocusLocation(mean("lat"), mean("lng"))}
              className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MapPin className="h-4 w-4" aria-hidden />
              Ver no mapa
            </button>
          )}
        </div>
      )}
      {services.length > 0 && (
        <p className={`text-xs leading-relaxed text-foreground/75 ${count > 0 ? "mt-2.5" : ""}`}>
          <span className="font-semibold text-foreground">Serviços:</span> {services.join(" · ")}
        </p>
      )}
    </section>
  );
}
