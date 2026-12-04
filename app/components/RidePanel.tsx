"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Share2, ShieldCheck, X } from "lucide-react";
import { endRide, rideErrorMessage, startRide } from "@/lib/transport/rides-api";
import {
  minutesUntil, rideHeadline, rideLink, ridePositionNote, rideShareText, saveOwnRide,
  type OwnRide, type Ride, type RideStop,
} from "@/lib/transport/rides";
import { useRide } from "@/lib/transport/use-ride";
import LineChip from "./LineChip";
import TurnstileWidget, { TURNSTILE_ENABLED } from "./TurnstileWidget";

/** A bus the passenger may be on, as the map shows it. */
export interface RideCandidate {
  line: string;
  routeId: number;
  tripId: number;
  directionId: number;
  vehicleId: string;
  headsign: string;
  color: string;
  textColor: string;
  /** Stops still ahead of the bus, in trip order. */
  stops: RideStop[];
}

interface RidePanelProps {
  candidate: RideCandidate | null;
  own: OwnRide | null;
  now: number;
  onCloseCandidate: () => void;
}

const CARD = "glass-panel-dense fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 right-3 z-30 max-h-[calc(100dvh-max(1rem,env(safe-area-inset-top))-max(0.75rem,env(safe-area-inset-bottom))-9.75rem)] overflow-y-auto rounded-[1.5rem] p-4 text-foreground md:left-[472px] md:right-auto md:top-4 md:max-h-[calc(100dvh-2rem)] md:w-88 md:max-w-[calc(100vw-488px)] lg:left-[512px] lg:max-w-[calc(100vw-528px)]";
const PRIMARY = "glass-interactive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";
const SECONDARY = "glass-interactive flex min-h-11 items-center justify-center rounded-xl border border-foreground/18 bg-background/60 px-3.5 text-sm font-semibold text-foreground hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";
const ICON_BUTTON = "glass-interactive touch-target -mr-1.5 -mt-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/75 hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type ShareResult = "shared" | "copied" | "failed";

async function shareRide(ride: Pick<Ride, "line" | "vehicleId" | "alightStop">, shareToken: string): Promise<ShareResult> {
  const url = rideLink(shareToken, window.location.origin);
  const text = rideShareText(ride);
  try {
    if (navigator.share) {
      await navigator.share({ title: "Acompanhe minha viagem", text, url });
      return "shared";
    }
    await navigator.clipboard.writeText(`${text} ${url}`);
    return "copied";
  } catch (error) {
    // Closing the share sheet is not a failure.
    if (error instanceof DOMException && error.name === "AbortError") return "shared";
    return "failed";
  }
}

const shareNotice: Record<ShareResult, string | null> = {
  shared: null,
  copied: "Link copiado. Cole na conversa com quem vai acompanhar.",
  failed: "Toque em Compartilhar link para enviar a viagem.",
};

function RideStatusPill({ active }: { active: boolean }) {
  return active ? (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cta/25 px-2.5 py-0.5 text-xs font-semibold text-foreground">
      <span className="relative flex h-2 w-2" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta opacity-75 motion-reduce:hidden" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-cta" />
      </span>
      Ao vivo
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-xs font-medium text-foreground/80 dark:bg-white/12">
      <span className="h-1.5 w-1.5 rounded-full bg-foreground/50" aria-hidden />
      Encerrada
    </span>
  );
}

/** Starting a ride on a bus tapped on the map, and following the ride this device shares. */
export default function RidePanel({ candidate, own, now, onCloseCandidate }: RidePanelProps) {
  const [notice, setNotice] = useState<string | null>(null);
  if (own) return <OwnRideCard own={own} now={now} notice={notice} onNotice={setNotice} />;
  if (candidate) {
    return <StartRideCard candidate={candidate} onClose={onCloseCandidate} onStarted={async (started, ride) => {
      onCloseCandidate();
      // Open the share sheet while the starting tap still has user activation.
      setNotice(shareNotice[await shareRide(ride, started.shareToken)]);
    }} />;
  }
  return null;
}

function StartRideCard({ candidate, onClose, onStarted }: {
  candidate: RideCandidate;
  onClose: () => void;
  onStarted: (own: OwnRide, ride: Ride) => void;
}) {
  const selectId = useId();
  const [stopId, setStopId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const started = await startRide({
        routeId: candidate.routeId, tripId: candidate.tripId, vehicleId: candidate.vehicleId,
        alightStopId: stopId ? Number(stopId) : null,
      }, turnstileToken || undefined);
      const own: OwnRide = {
        shareToken: started.shareToken, ownerToken: started.ownerToken,
        line: candidate.line, directionId: candidate.directionId, vehicleId: candidate.vehicleId,
      };
      saveOwnRide(own);
      onStarted(own, started.ride);
    } catch (failure) {
      setError(rideErrorMessage(failure, "Não foi possível começar a viagem agora."));
      setBusy(false);
    } finally {
      if (TURNSTILE_ENABLED) {
        setTurnstileToken("");
        setTurnstileResetKey(k => k + 1);
      }
    }
  };

  return (
    <section className={CARD} aria-labelledby={`${selectId}-title`}>
      <div className="flex items-start gap-2.5">
        <LineChip line={candidate.line} color={candidate.color} textColor={candidate.textColor} />
        <div className="min-w-0 flex-1">
          <h2 id={`${selectId}-title`} className="text-base font-semibold leading-tight">Compartilhar este ônibus</h2>
          <p className="mt-0.5 truncate text-xs text-foreground/75 tabular-nums">
            Veículo {candidate.vehicleId} · Sentido {candidate.headsign}
          </p>
        </div>
        <button type="button" onClick={onClose} className={ICON_BUTTON} aria-label="Fechar">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <label htmlFor={selectId} className="mt-3.5 block text-sm font-medium">
        Onde você vai descer? <span className="font-normal text-foreground/75">(opcional)</span>
      </label>
      <select
        id={selectId}
        value={stopId}
        onChange={(event) => setStopId(event.target.value)}
        disabled={busy}
        className="mt-1.5 min-h-11 w-full rounded-xl border border-foreground/20 bg-background/65 px-3 text-base text-foreground focus:bg-background/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="">Ainda não sei</option>
        {candidate.stops.map((stop, index) => <option key={`${stop.stopId}:${index}`} value={stop.stopId}>{stop.name}</option>)}
      </select>
      <TurnstileWidget action="rides" onToken={setTurnstileToken} resetKey={turnstileResetKey} />
      {TURNSTILE_ENABLED && !turnstileToken && <p className="mt-2 text-xs text-foreground/75">Verificando segurança…</p>}
      <div className="mt-3.5 flex">
        <button type="button" onClick={start} disabled={busy || (TURNSTILE_ENABLED && !turnstileToken)} className={PRIMARY}>
          <Share2 className="h-4 w-4 shrink-0" aria-hidden />
          {busy ? "Gerando link…" : "Enviar link ao vivo"}
        </button>
      </div>
      {error && <p role="alert" className="mt-2.5 rounded-xl bg-destructive/12 px-3 py-2 text-sm font-medium text-destructive">{error}</p>}
      <div className="mt-3 flex items-start gap-2 rounded-xl bg-foreground/[0.06] px-3 py-2 text-xs text-foreground/80 dark:bg-white/[0.08]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-foreground" aria-hidden />
        <span>Mostra apenas o GPS do ônibus — sua localização pessoal nunca é enviada</span>
      </div>
    </section>
  );
}

function OwnRideCard({ own, now, notice, onNotice }: { own: OwnRide; now: number; notice: string | null; onNotice: (notice: string | null) => void }) {
  const state = useRide(own.shareToken);
  const [minimized, setMinimized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ride = state.kind === "ready" ? state.ride : null;
  const done = state.kind === "missing" || ride?.status === "ended";

  const close = () => {
    onNotice(null);
    saveOwnRide(null);
  };
  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      await endRide(own.shareToken, own.ownerToken);
      close();
    } catch (failure) {
      const message = rideErrorMessage(failure, "Não foi possível encerrar a viagem agora.");
      if (message.startsWith("Viagem não encontrada")) close();
      else setError(message);
      setBusy(false);
    }
  };
  const share = async () => {
    if (ride) onNotice(shareNotice[await shareRide(ride, own.shareToken)]);
  };

  if (minimized) {
    const minutes = ride?.status === "active" ? minutesUntil(ride.arrivalAt, now) : null;
    const summary = done
      ? `Ônibus ${own.line} · encerrada`
      : minutes !== null
        ? `Ônibus ${own.line} · ${minutes} min`
        : `Ônibus ${own.line} · ao vivo`;
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        aria-label={`Expandir viagem compartilhada: ${summary}`}
        className="glass-pill glass-interactive fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 z-30 flex min-h-11 max-w-[calc(100vw-1.5rem)] items-center gap-2.5 px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:left-[472px] md:top-4 lg:left-[512px]"
      >
        <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
          {!done && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta opacity-75 motion-reduce:hidden" />}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${done ? "bg-muted-foreground/60" : "bg-cta"}`} />
        </span>
        <span className="truncate tabular-nums">{summary}</span>
        <ChevronUp className="h-4 w-4 shrink-0 text-foreground/75" aria-hidden />
      </button>
    );
  }

  return (
    <section className={CARD} aria-live="polite">
      <div className="flex items-start gap-2.5">
        <LineChip line={own.line} color={ride?.color ?? null} textColor={ride?.textColor ?? null} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold leading-tight">{done ? "Viagem encerrada" : "Viagem compartilhada"}</h2>
            <RideStatusPill active={!done} />
          </div>
          <p className="mt-0.5 truncate text-xs text-foreground/75 tabular-nums">
            Veículo {own.vehicleId}{ride?.headsign ? ` · Sentido ${ride.headsign}` : ""}
          </p>
        </div>
        {!done && (
          <button type="button" onClick={() => setMinimized(true)} className={ICON_BUTTON} aria-label="Minimizar">
            <ChevronDown className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>

      {state.kind === "loading" ? (
        <div className="mt-3 space-y-2" role="status" aria-label="Carregando a viagem">
          <div className="skeleton-shimmer h-5 w-3/4 rounded-lg" />
          <div className="skeleton-shimmer h-4 w-1/2 rounded-lg" />
        </div>
      ) : (
        <p className="mt-3 text-base font-semibold leading-snug">
          {state.kind === "missing"
            ? "Esta viagem já terminou."
            : ride
              ? rideHeadline(ride, now)
              : "Sem conexão com o servidor. Tentando de novo…"}
        </p>
      )}

      {ride && ridePositionNote(ride, now) && <p className="mt-1 text-xs text-foreground/75">{ridePositionNote(ride, now)}</p>}
      {notice && !done && <p role="status" className="mt-2.5 rounded-xl bg-foreground/[0.06] px-3 py-2 text-xs font-medium text-foreground dark:bg-white/[0.08]">{notice}</p>}
      {error && <p role="alert" className="mt-2.5 rounded-xl bg-destructive/12 px-3 py-2 text-sm font-medium text-destructive">{error}</p>}

      <div className="mt-3.5 flex flex-col gap-2 min-[360px]:flex-row">
        {done ? (
          <button type="button" onClick={close} className={PRIMARY}>Fechar</button>
        ) : (
          <>
            <button type="button" onClick={share} disabled={!ride || busy} className={PRIMARY}>
              <Share2 className="h-4 w-4 shrink-0" aria-hidden />
              Compartilhar link
            </button>
            <button type="button" onClick={finish} disabled={busy} className={SECONDARY}>Encerrar viagem</button>
          </>
        )}
      </div>
    </section>
  );
}
