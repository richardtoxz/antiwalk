"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, ChevronDown, X } from "lucide-react";
import {
  cancelBoardingAlert,
  createBoardingAlert,
  forgetBoardingAlert,
  isSameKind,
  isWeekday,
  readRingingAlerts,
  type BoardingAlert,
  type BoardingLine,
  type PlannedBus,
} from "@/lib/transport/boarding-alerts";
import { readInstallState, readInstallStateOnServer, subscribeInstallState } from "@/lib/pwa/install";
import { useWebPush } from "@/lib/transport/hooks";
import { pushErrorMessage } from "@/lib/transport/push";
import { cn } from "@/lib/utils";
import TurnstileWidget, { TURNSTILE_ENABLED } from "../TurnstileWidget";

const alertsKey = ["push", "boarding-alerts"] as const;

/** The alerts this device created, kept up to date as they fire. */
export function useBoardingAlerts() {
  const push = useWebPush();
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: alertsKey,
    queryFn: () => (push ? readRingingAlerts(push) : []),
    enabled: Boolean(push),
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    if (!push) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "boarding-alert-fired") return;
      void forgetBoardingAlert(event.data.id).then(() => client.invalidateQueries({ queryKey: alertsKey }));
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [client, push]);

  return { push, data, refresh: () => client.invalidateQueries({ queryKey: alertsKey }) };
}

export default function BoardingAlerts({ stopId, stopName, arrivals, now, planned, inTrip }: {
  stopId: number;
  stopName?: string;
  arrivals: BoardingLine[];
  now: number;
  /** Warns when to leave for this bus, instead of when any bus of the line is close. */
  planned?: PlannedBus;
  /** During a trip there is no time to install the app: the hint about it stays in the rest of the app. */
  inTrip?: boolean;
}) {
  const { push, data, refresh } = useBoardingAlerts();
  const install = useSyncExternalStore(subscribeInstallState, readInstallState, readInstallStateOnServer);
  const [open, setOpen] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);

  // Apple only allows alerts in web apps added to the home screen.
  if (!push && install.kind === "ios" && arrivals.length > 0 && !inTrip) {
    return (
      <p className="mt-3 text-xs leading-relaxed text-foreground/80">
        Para receber avisos de ônibus no iPhone, toque em <strong>Compartilhar</strong> no navegador e em{" "}
        <strong>Adicionar à Tela de Início</strong>. Depois abra o Antiwalk por lá.
      </p>
    );
  }
  if (!push || !data) return null;

  // One action per route, even when the same line has several arrivals. Keep
  // cancellation reachable if the arrival disappears or a filter changes.
  const active = data.filter((a) => a.stopId === stopId && Date.parse(a.expiresAt) > now && isSameKind(a, planned));
  const lines = new Map<number, BoardingLine>();
  for (const item of [...active, ...arrivals]) {
    if (Number.isSafeInteger(item.routeId) && item.routeId > 0) lines.set(item.routeId, item);
  }
  if (!lines.size) return null;

  const toggle = async (item: BoardingLine, alert?: BoardingAlert) => {
    if (busy !== null || (!alert && TURNSTILE_ENABLED && !token)) return;
    setBusy(item.routeId);
    setError(null);
    try {
      if (alert) await cancelBoardingAlert(alert);
      else await createBoardingAlert(push, { ...item, stopId, stopName }, planned && { ...planned, repeat }, token);
      await refresh();
    } catch (failure) {
      setError(pushErrorMessage(failure));
    } finally {
      if (!alert && TURNSTILE_ENABLED) {
        setToken("");
        setResetKey((key) => key + 1);
      }
      setBusy(null);
    }
  };

  return (
    <div className="mt-3 rounded-2xl border border-foreground/15 bg-background/50 px-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { setOpen(!open); setToken(""); }}
        className="glass-interactive flex min-h-11 w-full items-center gap-2 rounded-xl text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {active.length ? <BellRing className="h-4 w-4 text-amber-800 dark:text-cta" aria-hidden />
          : <Bell className="h-4 w-4" aria-hidden />}
        {planned ? "Avisar na hora de sair" : "Avisar 5 min antes do embarque"}
        {active.length > 0 && <span className="rounded-full bg-cta/25 px-2">{active.length}</span>}
        <ChevronDown className={cn("ml-auto h-4 w-4", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="pb-3">
          <p className="mb-2 text-xs text-foreground/75">
            {planned
              ? `Avisamos ${planned.leadMinutes} min antes de o ônibus passar, pelo GPS dele ou, sem GPS, pela tabela.`
              : "Escolha a linha. O aviso depende do GPS ao vivo e vale por até 1 hora."}
          </p>
          {planned && isWeekday(planned.expectedAt) && !active.length && (
            <label className="mb-1 flex min-h-11 items-center gap-2.5 text-xs font-semibold">
              <input
                type="checkbox"
                checked={repeat}
                onChange={(event) => setRepeat(event.target.checked)}
                className="h-4 w-4 accent-foreground"
              />
              Repetir por 3 meses, de segunda a sexta, menos feriados
            </label>
          )}
          <div className="flex flex-wrap gap-1.5">
            {[...lines.values()].map((item) => {
              const alert = active.find((a) => a.routeId === item.routeId);
              return (
                <button
                  key={item.routeId}
                  type="button"
                  onClick={() => toggle(item, alert)}
                  disabled={busy !== null || (!alert && TURNSTILE_ENABLED && !token)}
                  aria-label={`${alert ? "Cancelar" : "Ligar"} aviso da linha ${item.line}`}
                  className={cn(
                    "glass-interactive inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                    alert ? "bg-cta/25 text-foreground" : "glass-pill text-foreground",
                  )}
                >
                  {alert && <X className="h-3.5 w-3.5" aria-hidden />}
                  {busy === item.routeId ? "Atualizando…" : alert ? `Cancelar · ${item.line}` : planned ? "Ligar aviso" : item.line}
                </button>
              );
            })}
          </div>
          {lines.size > active.length && TURNSTILE_ENABLED && (
            <TurnstileWidget action="boarding" onToken={setToken} resetKey={resetKey} waiting={!token} />
          )}
          {error && <p role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}
