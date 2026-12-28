"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { CloudOff, RefreshCw, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { readConnection, readConnectionOnServer, retryNow, subscribeConnection } from "@/lib/transport/connection";

export function useConnection() {
  return useSyncExternalStore(subscribeConnection, readConnection, readConnectionOnServer);
}

/** One notice for the whole app while the transit API cannot be reached. */
export default function ConnectionBanner({ className }: { className?: string }) {
  const connection = useConnection();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (connection.status === "online") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [connection.status]);

  if (connection.status === "online") return null;

  const isOffline = connection.status === "offline";
  const seconds = connection.nextRetryAt ? Math.max(0, Math.ceil((connection.nextRetryAt - now) / 1000)) : null;
  const title = isOffline ? "Você está sem internet" : "Sem resposta do servidor";
  const description = isOffline
    ? "Exibindo apenas os dados salvos no aparelho. Os ônibus ao vivo voltam quando a rede retornar."
    : "Exibindo os últimos dados salvos no aparelho enquanto tentamos restabelecer a conexão.";
  const StatusIcon = isOffline ? WifiOff : CloudOff;

  return (
    <div role="status" aria-live="polite" className={cn("glass-card-elevated mb-4 p-3.5", className)}>
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cta/25 text-foreground ring-1 ring-inset ring-cta/40">
          <StatusIcon className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-foreground">{title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-foreground/80">{description}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground/75 tabular-nums">
          {seconds !== null && seconds > 0 ? `Nova tentativa em ${seconds} s` : "Tentando reconectar…"}
        </span>
        <button
          type="button"
          onClick={retryNow}
          className="glass-interactive inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Tentar agora
        </button>
      </div>
    </div>
  );
}
