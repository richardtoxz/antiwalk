"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CloudOff, RefreshCw, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  readConnection,
  readConnectionOnServer,
  retryNow,
  subscribeConnection,
  type ConnectionState,
} from "@/lib/transport/connection";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";

const MANUAL_RETRY_FEEDBACK_MS = 4500;
const OFFLINE_RETRY_FEEDBACK_MS = 800;

export function useConnection() {
  return useSyncExternalStore(
    subscribeConnection,
    readConnection,
    readConnectionOnServer,
  );
}

/** Mounted only when disconnected and visible, so the 1s clock never ticks while online or hidden. */
function RetryCountdown({ nextRetryAt }: { nextRetryAt: number }) {
  const now = useVisibleClock(1000);
  const seconds =
    now > 0 ? Math.max(0, Math.ceil((nextRetryAt - now) / 1000)) : null;

  return (
    <span
      aria-live="off"
      className="text-xs font-medium text-foreground/75 tabular-nums"
    >
      {seconds !== null && seconds > 0
        ? `Nova tentativa em ${seconds} s`
        : "Tentando reconectar…"}
    </span>
  );
}

function DisconnectedBanner({
  connection,
  className,
}: {
  connection: ConnectionState;
  className?: string;
}) {
  const visible = usePageVisible();
  const [retryProbe, setRetryProbe] = useState<{
    prevNextRetryAt: number | null;
  } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const busy =
    retryProbe !== null &&
    connection.nextRetryAt === retryProbe.prevNextRetryAt;

  const handleRetry = () => {
    if (busy) return;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setRetryProbe({ prevNextRetryAt: connection.nextRetryAt });
    retryNow();
    const feedbackMs =
      connection.status === "offline"
        ? OFFLINE_RETRY_FEEDBACK_MS
        : MANUAL_RETRY_FEEDBACK_MS;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setRetryProbe(null);
    }, feedbackMs);
  };

  const isOffline = connection.status === "offline";
  const title = isOffline
    ? "Você está sem internet"
    : "Sem resposta do servidor";
  const description = isOffline
    ? "Exibindo apenas os dados salvos no aparelho. Os ônibus ao vivo voltam quando a rede retornar."
    : "Exibindo os últimos dados salvos no aparelho enquanto tentamos restabelecer a conexão.";
  const StatusIcon = isOffline ? WifiOff : CloudOff;

  return (
    <div className={cn("glass-card-elevated mb-4 p-3.5", className)}>
      <div role="status" aria-live="polite" className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cta/25 text-foreground ring-1 ring-inset ring-cta/40">
          <StatusIcon className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-foreground">
            {title}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-foreground/80">
            {description}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {busy ? (
          <span
            aria-live="off"
            className="text-xs font-medium text-foreground/75"
          >
            Tentando reconectar…
          </span>
        ) : visible && connection.nextRetryAt !== null ? (
          <RetryCountdown nextRetryAt={connection.nextRetryAt} />
        ) : (
          <span
            aria-live="off"
            className="text-xs font-medium text-foreground/75"
          >
            {isOffline
              ? "Aguardando sinal de internet…"
              : "Tentando reconectar…"}
          </span>
        )}
        <button
          type="button"
          onClick={handleRetry}
          disabled={busy}
          aria-busy={busy}
          className="glass-interactive inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs disabled:opacity-65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RefreshCw
            className={cn(
              "h-3.5 w-3.5",
              busy && "animate-spin motion-reduce:animate-none",
            )}
            aria-hidden
          />
          {busy ? "Tentando…" : "Tentar agora"}
        </button>
      </div>
    </div>
  );
}

/** One notice for the whole app while the transit API cannot be reached. */
export default function ConnectionBanner({ className }: { className?: string }) {
  const connection = useConnection();
  if (connection.status === "online") return null;
  return <DisconnectedBanner connection={connection} className={className} />;
}
