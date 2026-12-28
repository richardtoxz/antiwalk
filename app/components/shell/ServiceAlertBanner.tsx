"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Clock, ExternalLink, Info, X } from "lucide-react";
import {
  filterNetworkWideAlerts,
  formatServiceAlert,
  type FormattedServiceAlert,
} from "@/lib/transport/alerts";
import { useMetroStationsQuery } from "@/lib/transport/hooks";
import { useServiceAlerts } from "@/lib/transport/use-service-alerts";
import { cn } from "@/lib/utils";

function alertToneStyles(tone: FormattedServiceAlert["tone"]) {
  switch (tone) {
    case "critical":
      return {
        border: "border-destructive/40",
        iconWrap: "bg-destructive/15 text-destructive",
        badge: "bg-destructive/15 text-destructive",
        Icon: AlertTriangle,
      };
    case "warning":
      return {
        border: "border-amber-700/35 dark:border-amber-400/35",
        iconWrap: "bg-amber-500/20 text-amber-950 dark:bg-amber-400/20 dark:text-amber-200",
        badge: "bg-amber-500/20 text-amber-950 dark:bg-amber-400/20 dark:text-amber-200",
        Icon: Clock,
      };
    case "info":
    default:
      return {
        border: "border-sky-700/30 dark:border-sky-400/30",
        iconWrap: "bg-sky-500/15 text-sky-950 dark:bg-sky-400/20 dark:text-sky-200",
        badge: "bg-sky-500/15 text-sky-950 dark:bg-sky-400/20 dark:text-sky-200",
        Icon: Info,
      };
  }
}

export interface ServiceAlertBannerProps {
  isOpenExplore: boolean;
  hidden?: boolean;
}

/**
 * Compact, dismissible notice floating over the map for network-wide service alerts
 * (`interruption`, `schedule_change`, or untargeted alerts; never `platform_status`).
 */
export default function ServiceAlertBanner({
  isOpenExplore,
  hidden = false,
}: ServiceAlertBannerProps) {
  const { alerts, dismissedIds, dismissAlert } = useServiceAlerts();
  const stationsQuery = useMetroStationsQuery();
  const [expanded, setExpanded] = useState(false);

  const visibleAlerts = useMemo(
    () =>
      filterNetworkWideAlerts(alerts, dismissedIds).map((alert) =>
        formatServiceAlert(alert, stationsQuery.data),
      ),
    [alerts, dismissedIds, stationsQuery.data],
  );

  if (hidden || visibleAlerts.length === 0) {
    return null;
  }

  const primary = visibleAlerts[0];
  const restCount = visibleAlerts.length - 1;
  const shownAlerts = expanded ? visibleAlerts : [primary];

  return (
    <aside
      aria-label="Avisos de serviço"
      className={cn(
        "fixed left-3 right-3 top-[calc(max(1rem,env(safe-area-inset-top))+4.25rem)] z-20 space-y-2",
        isOpenExplore
          ? "md:left-[96px] md:right-auto md:top-[5.5rem] md:w-[360px] lg:w-[400px]"
          : "md:left-[472px] md:right-auto md:top-4 md:w-[360px] md:max-w-[calc(100vw-488px)] lg:left-[512px] lg:max-w-[calc(100vw-528px)]",
      )}
    >
      {shownAlerts.map((alert, index) => {
        const { border, iconWrap, badge, Icon } = alertToneStyles(alert.tone);
        const isFirst = index === 0;

        return (
          <div
            key={alert.id}
            role={alert.tone === "critical" ? "alert" : "status"}
            className={cn(
              "glass-card-elevated rounded-[1.25rem] border p-2.5 pl-3 text-foreground",
              border,
            )}
          >
            <div className="flex items-start gap-2.5">
              <span
                className={cn(
                  "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                  iconWrap,
                )}
                aria-hidden
              >
                <Icon className="h-4 w-4" />
              </span>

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

                <p className="mt-1 text-xs font-semibold leading-snug text-foreground">
                  {alert.title}
                </p>

                {alert.description && (
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-foreground/80">
                    {alert.description}
                  </p>
                )}

                {(alert.url || (isFirst && restCount > 0)) && (
                  <div className="-mb-1.5 -ml-2.5 mt-0.5 flex flex-wrap items-center gap-1">
                    {alert.url && (
                      <a
                        href={alert.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="glass-interactive inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-foreground underline decoration-foreground/40 underline-offset-2 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span>Saiba mais</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      </a>
                    )}
                    {isFirst && restCount > 0 && (
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpanded((prev) => !prev)}
                        className="glass-interactive inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-foreground/85 hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="tabular-nums">
                          {expanded
                            ? "Mostrar menos"
                            : restCount === 1
                              ? "+1 aviso"
                              : `+${restCount} avisos`}
                        </span>
                        <ChevronDown
                          className={cn(
                            "h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none",
                            expanded && "rotate-180",
                          )}
                          aria-hidden
                        />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => dismissAlert(alert.id)}
                aria-label={`Dispensar aviso: ${alert.title}`}
                className="touch-target glass-interactive -mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/75 hover:bg-foreground/[0.08] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
        );
      })}
    </aside>
  );
}
