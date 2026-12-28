"use client";

import { useMemo } from "react";
import { AlertTriangle, Clock, ExternalLink, Info, Radio } from "lucide-react";
import {
  filterBusLineAlerts,
  filterStationAlerts,
  formatServiceAlert,
  type FormattedServiceAlert,
  type StationNameLookup,
} from "@/lib/transport/alerts";
import { useServiceAlerts } from "@/lib/transport/use-service-alerts";
import { cn } from "@/lib/utils";

function cardToneClasses(alert: FormattedServiceAlert) {
  if (alert.kind === "platform_status") {
    return {
      container:
        "border-border/80 bg-foreground/[0.045] text-foreground dark:bg-white/[0.06]",
      badge:
        "bg-foreground/[0.09] text-foreground/85 dark:bg-white/[0.12] dark:text-foreground",
      Icon: Radio,
    };
  }
  switch (alert.tone) {
    case "critical":
      return {
        container: "border-destructive/40 bg-destructive/10 text-foreground",
        badge: "bg-destructive/15 text-destructive",
        Icon: AlertTriangle,
      };
    case "warning":
      return {
        container:
          "border-amber-700/30 bg-amber-500/15 text-foreground dark:border-amber-400/30 dark:bg-amber-400/15",
        badge:
          "bg-amber-500/20 text-amber-950 dark:bg-amber-400/20 dark:text-amber-200",
        Icon: Clock,
      };
    case "info":
    default:
      return {
        container:
          "border-sky-700/30 bg-sky-500/12 text-foreground dark:border-sky-300/30 dark:bg-sky-400/15",
        badge:
          "bg-sky-500/20 text-sky-950 dark:bg-sky-400/20 dark:text-sky-200",
        Icon: Info,
      };
  }
}

export interface ServiceAlertsSectionProps {
  stationCode?: string;
  stationName?: string;
  line?: string;
  routeId?: number;
}

/**
 * Inline service alerts for an open metro station or focused bus line inside the detail sheet.
 * Renders nothing when there are no matching alerts or the alerts feed is unavailable.
 */
export default function ServiceAlertsSection({
  stationCode,
  stationName,
  line,
  routeId,
}: ServiceAlertsSectionProps) {
  const { alerts } = useServiceAlerts();

  const formattedAlerts = useMemo(() => {
    const matched = stationCode
      ? filterStationAlerts(alerts, stationCode)
      : filterBusLineAlerts(alerts, { line, routeId });

    if (matched.length === 0) return [];

    const stationNames: StationNameLookup | undefined =
      stationCode && stationName ? { [stationCode]: stationName } : undefined;

    return matched.map((alert) => formatServiceAlert(alert, stationNames));
  }, [alerts, stationCode, stationName, line, routeId]);

  if (formattedAlerts.length === 0) {
    return null;
  }

  return (
    <section className="mt-3 space-y-2" aria-label="Avisos de serviço">
      {formattedAlerts.map((alert) => {
        const { container, badge, Icon } = cardToneClasses(alert);

        return (
          <div
            key={alert.id}
            role={alert.tone === "critical" ? "alert" : "status"}
            className={cn("rounded-[1.125rem] border px-3 py-2.5 text-xs", container)}
          >
            <div className="flex items-start gap-2">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-foreground/80" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                      badge,
                    )}
                  >
                    {alert.badgeLabel}
                  </span>
                  {alert.source && (
                    <span className="truncate text-[11px] font-medium text-foreground/70">
                      {alert.source}
                    </span>
                  )}
                </div>
                <p className="mt-1 font-semibold leading-snug text-foreground">
                  {alert.title}
                </p>
                {alert.description && (
                  <p className="mt-0.5 leading-relaxed text-foreground/80">
                    {alert.description}
                  </p>
                )}
                {alert.url && (
                  <a
                    href={alert.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="glass-interactive -mb-1.5 -ml-2 mt-0.5 inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-xs font-semibold text-foreground underline decoration-foreground/40 underline-offset-2 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span>Mais detalhes</span>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  </a>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
