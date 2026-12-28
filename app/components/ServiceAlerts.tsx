"use client";

import { useState } from "react";
import { AlertTriangle, Clock, ExternalLink, Info, X } from "lucide-react";
import {
  networkAlerts,
  readDismissedAlerts,
  writeDismissedAlerts,
  type ServiceAlert,
} from "@/lib/transport/alerts";
import { useServiceAlertsQuery } from "@/lib/transport/hooks";
import { cn } from "@/lib/utils";

const KINDS: Record<string, { Icon: typeof Info; tone: string }> = {
  interruption: { Icon: AlertTriangle, tone: "text-destructive" },
  schedule_change: { Icon: Clock, tone: "text-amber-900 dark:text-amber-300" },
};
const OTHER_KIND = { Icon: Info, tone: "text-foreground/75" };

function AlertCard({
  alert,
  className,
  onDismiss,
}: {
  alert: ServiceAlert;
  className: string;
  onDismiss?: () => void;
}) {
  const { Icon, tone } = KINDS[alert.kind] ?? OTHER_KIND;
  return (
    <li className={cn("flex items-start gap-2.5 rounded-[1.25rem] p-3 text-xs text-foreground", className)}>
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone)} aria-hidden />
      <div className="min-w-0 flex-1 leading-relaxed">
        <p className="font-semibold">{alert.title}</p>
        {alert.description && <p className="text-foreground/80">{alert.description}</p>}
        {alert.kind === "platform_status" && (
          <p className="text-foreground/80">
            Só a previsão ao vivo dessa plataforma está afetada. Isso não indica estação fechada.
          </p>
        )}
        <p className="mt-0.5 text-foreground/70">Fonte: {alert.source}</p>
        {alert.url?.startsWith("https://") && (
          <a
            href={alert.url}
            target="_blank"
            rel="noopener noreferrer"
            className="-mb-2 inline-flex min-h-11 items-center gap-1 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Saiba mais
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dispensar aviso: ${alert.title}`}
          className="glass-interactive -mr-1.5 -mt-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </li>
  );
}

/** Alerts about the open station or line, inside its sheet. */
export function ServiceAlertsSection({ select }: { select: (alerts: ServiceAlert[]) => ServiceAlert[] }) {
  const alerts = select(useServiceAlertsQuery().data ?? []);
  if (!alerts.length) return null;
  return (
    <ul className="mt-3 space-y-2" aria-label="Avisos de serviço">
      {alerts.map((alert) => (
        <AlertCard key={alert.id} alert={alert} className="glass-card" />
      ))}
    </ul>
  );
}

/** Network-wide alerts over the map, each shown until dismissed on this device. */
export function ServiceAlertBanner({ className }: { className: string }) {
  const { data = [] } = useServiceAlertsQuery();
  const [dismissed, setDismissed] = useState(readDismissedAlerts);
  const alerts = networkAlerts(data).filter((alert) => !dismissed.includes(alert.id));

  const dismiss = (id: string) => {
    const next = [...dismissed, id];
    setDismissed(next);
    writeDismissedAlerts(next);
  };

  return (
    <div role="status" className={className}>
      <ul aria-label="Avisos de serviço" className="max-h-[40dvh] space-y-2 overflow-y-auto">
        {alerts.map((alert) => (
          <AlertCard key={alert.id} alert={alert} className="glass-card-elevated" onDismiss={() => dismiss(alert.id)} />
        ))}
      </ul>
    </div>
  );
}
