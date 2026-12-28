"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Bell,
  BellRing,
  ChevronDown,
  ChevronUp,
  Share2,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { useAlightAlert } from "@/lib/hooks/useAlightAlert";
import { useWebPush } from "@/lib/transport/hooks";
import { HttpError } from "@/lib/transport/http";
import { hasRidePush, pushErrorMessage, requestPushSubscription, setRidePush } from "@/lib/transport/push";
import { endRide, rideErrorMessage, startRide } from "@/lib/transport/rides-api";
import {
  isRideLive,
  minutesUntil,
  rideHeadline,
  rideLink,
  ridePositionNote,
  rideShareText,
  saveOwnRide,
  type OwnRide,
  type Ride,
  type RideStop,
} from "@/lib/transport/rides";
import { useRide } from "@/lib/transport/use-ride";
import { cn } from "@/lib/utils";
import LineChip from "./LineChip";
import TurnstileWidget, { TURNSTILE_ENABLED } from "./TurnstileWidget";
import CrowdingReport from "./ride/CrowdingReport";
import RideStatusPill, {
  RIDE_DANGER_BUTTON,
  RIDE_ICON_BUTTON,
  RIDE_PRIMARY_BUTTON,
  RIDE_SECONDARY_BUTTON,
} from "./ride/RideStatusPill";

/** A bus the passenger may be on, as the map shows it. */
export interface RideCandidate {
  line: string;
  routeId: number;
  tripId: number;
  directionId: number;
  vehicleId: string;
  headsign: string;
  color: string;
  /** Stops still ahead of the bus, in trip order. */
  stops: RideStop[];
  /** Where the passenger gets off, when already known. */
  alightStopId?: number;
}

export interface RidePanelProps {
  candidate: RideCandidate | null;
  own: OwnRide | null;
  /** Whether the guide of a planned journey waits under this card. */
  hasGuide: boolean;
  now: number;
  onCloseCandidate: () => void;
}

const CARD =
  'glass-panel-dense fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 right-3 z-20 max-h-[calc(100dvh-max(1rem,env(safe-area-inset-top))-max(0.75rem,env(safe-area-inset-bottom))-9.75rem)] overflow-y-auto rounded-[1.5rem] p-4 text-foreground md:left-[96px] md:right-auto md:top-4 md:max-h-[calc(100dvh-2rem)] md:w-88 md:max-w-[calc(100vw-112px)] [[data-drawer-open="true"]_&]:md:left-[472px] [[data-drawer-open="true"]_&]:md:max-w-[calc(100vw-488px)] [[data-drawer-open="true"]_&]:lg:left-[512px] [[data-drawer-open="true"]_&]:lg:max-w-[calc(100vw-528px)]';

const MINIMIZED_PILL =
  'glass-pill glass-interactive fixed top-[calc(max(1rem,env(safe-area-inset-top))+4.5rem)] left-3 z-20 flex min-h-11 max-w-[calc(100vw-1.5rem)] items-center gap-2.5 px-3.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:left-[96px] md:top-4 [[data-drawer-open="true"]_&]:md:left-[472px] [[data-drawer-open="true"]_&]:lg:left-[512px]';

type ShareResult = "shared" | "copied" | "failed";

async function shareRide(
  ride: Pick<Ride, "line" | "vehicleId" | "alightStop">,
  shareToken: string,
): Promise<ShareResult> {
  const url = rideLink(shareToken, window.location.origin);
  const text = rideShareText(ride);

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Acompanhe minha viagem", text, url });
      return "shared";
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") {
        return "shared";
      }
      // Fall through to clipboard when share rejects (e.g. NotAllowedError after async startRide).
    }
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.clipboard?.writeText === "function"
    ) {
      await navigator.clipboard.writeText(`${text} ${url}`);
      return "copied";
    }
  } catch {
    // Clipboard unavailable or blocked.
  }

  return "failed";
}

const shareNotice: Record<ShareResult, string | null> = {
  shared: null,
  copied: "Link copiado. Cole na conversa com quem vai acompanhar.",
  failed: "Toque em Compartilhar link para enviar a viagem.",
};

/** Starting a ride on a bus tapped on the map, and following the ride this device shares. */
export default function RidePanel({
  candidate,
  own,
  hasGuide,
  now,
  onCloseCandidate,
}: RidePanelProps) {
  const [notice, setNotice] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (own) {
    return (
      <OwnRideCard
        key={own.shareToken}
        own={own}
        hasGuide={hasGuide}
        now={now}
        notice={notice}
        onNotice={setNotice}
        pushError={pushError}
        onPushError={setPushError}
      />
    );
  }
  if (candidate) {
    return (
      <StartRideCard
        key={`${candidate.routeId}:${candidate.tripId}:${candidate.vehicleId}`}
        candidate={candidate}
        now={now}
        onClose={onCloseCandidate}
        onStarted={async (started, ride, share) => {
          setPushError(null);
          onCloseCandidate();
          if (share) setNotice(shareNotice[await shareRide(ride, started.shareToken)]);
        }}
        onAlertFailed={(reason) => setPushError(`O aviso para descer não foi ligado. ${reason}`)}
      />
    );
  }
  return null;
}

function StartRideCard({
  candidate,
  now,
  onClose,
  onStarted,
  onAlertFailed,
}: {
  candidate: RideCandidate;
  now: number;
  onClose: () => void;
  onStarted: (own: OwnRide, ride: Ride, share: boolean) => void;
  onAlertFailed: (reason: string) => void;
}) {
  const selectId = useId();
  const push = useWebPush();
  const [stopId, setStopId] = useState(
    candidate.stops.some((stop) => stop.stopId === candidate.alightStopId) ? String(candidate.alightStopId) : "",
  );
  const [busy, setBusy] = useState<"share" | "alert" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const start = async (goal: "share" | "alert") => {
    setBusy(goal);
    setError(null);
    try {
      // Before the ride starts: browsers only ask for permission right after a tap.
      if (goal === "alert" && push) await requestPushSubscription(push);
      const started = await startRide(
        {
          routeId: candidate.routeId,
          tripId: candidate.tripId,
          vehicleId: candidate.vehicleId,
          alightStopId: stopId ? Number(stopId) : null,
        },
        turnstileToken || undefined,
      );
      const own: OwnRide = {
        shareToken: started.shareToken,
        ownerToken: started.ownerToken,
        line: candidate.line,
        directionId: candidate.directionId,
        vehicleId: candidate.vehicleId,
      };
      saveOwnRide(own);
      onStarted(own, started.ride, goal === "share");
      // The ride card takes over from here: it says why and lets the passenger try again.
      if (goal === "alert") await setRidePush(own, push).catch((failure) => onAlertFailed(pushErrorMessage(failure)));
    } catch (failure) {
      if (!mountedRef.current) return;
      setError(
        failure instanceof DOMException
          ? pushErrorMessage(failure)
          : rideErrorMessage(failure, "Não foi possível começar a viagem agora."),
      );
      setBusy(null);
      if (TURNSTILE_ENABLED) {
        setTurnstileToken("");
        setTurnstileResetKey((k) => k + 1);
      }
    }
  };

  const blocked = busy !== null || (TURNSTILE_ENABLED && !turnstileToken);

  return (
    <section className={CARD} aria-labelledby={`${selectId}-title`}>
      <div className="flex items-start gap-2.5">
        <LineChip
          line={candidate.line}
          color={candidate.color}
        />
        <div className="min-w-0 flex-1">
          <h2
            id={`${selectId}-title`}
            className="text-base font-semibold leading-tight"
          >
            Estou neste ônibus
          </h2>
          <p className="mt-0.5 truncate text-xs text-foreground/75 tabular-nums">
            Veículo {candidate.vehicleId} · Sentido {candidate.headsign}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={RIDE_ICON_BUTTON}
          aria-label="Fechar"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <label htmlFor={selectId} className="mt-3.5 block text-sm font-medium">
        Onde você vai descer?{" "}
        <span className="font-normal text-foreground/75">(opcional)</span>
      </label>
      <select
        id={selectId}
        value={stopId}
        onChange={(event) => setStopId(event.target.value)}
        disabled={busy !== null}
        className="mt-1.5 min-h-11 w-full rounded-xl border border-foreground/20 bg-background/65 px-3 text-base text-foreground focus:bg-background/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="">Ainda não sei</option>
        {candidate.stops.map((stop, index) => (
          <option key={`${stop.stopId}:${index}`} value={stop.stopId}>
            {stop.name}
          </option>
        ))}
      </select>
      <TurnstileWidget
        action="rides"
        onToken={setTurnstileToken}
        resetKey={turnstileResetKey}
        waiting={!turnstileToken}
      />
      <div className="mt-3.5 flex flex-col gap-2">
        {push && stopId && (
          <button
            type="button"
            onClick={() => void start("alert")}
            disabled={blocked}
            className={RIDE_PRIMARY_BUTTON}
          >
            <BellRing className="h-4 w-4 shrink-0" aria-hidden />
            {busy === "alert" ? "Ligando o aviso…" : "Avisar para descer"}
          </button>
        )}
        <button
          type="button"
          onClick={() => void start("share")}
          disabled={blocked}
          className={push && stopId ? RIDE_SECONDARY_BUTTON : RIDE_PRIMARY_BUTTON}
        >
          <Share2 className="h-4 w-4 shrink-0" aria-hidden />
          {busy === "share" ? "Gerando link…" : "Enviar link ao vivo"}
        </button>
      </div>
      {error && (
        <p
          role="alert"
          className="mt-2.5 rounded-xl bg-destructive/12 px-3 py-2 text-sm font-medium text-destructive"
        >
          {error}
        </p>
      )}
      <CrowdingReport vehicleId={candidate.vehicleId} now={now} />
      <div className="mt-3 flex items-start gap-2 rounded-xl bg-foreground/[0.06] px-3 py-2 text-xs text-foreground/80 dark:bg-white/[0.08]">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-foreground"
          aria-hidden
        />
        <span>
          Quem abrir o link vê o ônibus e a parada onde você vai descer. Sua
          localização não é enviada.
        </span>
      </div>
    </section>
  );
}

function OwnRideCard({
  own,
  hasGuide,
  now,
  notice,
  onNotice,
  pushError,
  onPushError,
}: {
  own: OwnRide;
  hasGuide: boolean;
  now: number;
  notice: string | null;
  onNotice: (notice: string | null) => void;
  pushError: string | null;
  onPushError: (error: string | null) => void;
}) {
  const headingId = useId();
  const state = useRide(own.shareToken);
  const [minimized, setMinimized] = useState(false);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const ride = state.kind === "ready" ? state.ride : null;
  const trip = state.kind === "ready" ? state.trip : null;
  const done = state.kind === "missing" || ride?.status === "ended";
  // Off the bus, the journey guide under this card has the next step. A ride that lost its bus
  // stays, because the passenger still counts on its alert.
  const lostBus = ride?.endedReason === "signal-lost" || ride?.endedReason === "expired" ||
    (ride?.endedReason === "trip-finished" && ride.alightStop !== null);
  useEffect(() => {
    if (done && hasGuide && !lostBus) saveOwnRide(null);
  }, [done, hasGuide, lostBus]);
  const push = useWebPush(!done && Boolean(ride?.alightStop));
  const alightAlertEnabled = own.openAlert === true;
  // Blocking notifications also turns this alert off.
  const pushOn = hasRidePush(own.shareToken);
  const alertOn = alightAlertEnabled || pushOn;
  // Push may not come, and does not say that the bus was lost: any alert speaks up here at the end.
  const alight = useAlightAlert(ride, alightAlertEnabled || (pushOn && done), trip, own.shareToken, now);
  const live = isRideLive(ride, now);
  const positionNote = ride ? ridePositionNote(ride, now, alertOn) : null;

  const togglePush = async () => {
    if (!push || pushBusy) return;
    setPushBusy(true);
    onPushError(null);
    try {
      await setRidePush(own, pushOn ? null : push);
    } catch (failure) {
      onPushError(pushErrorMessage(failure));
    } finally {
      setPushBusy(false);
    }
  };

  const stopsRemainingLabel =
    !done && ride?.alightStop && alight.stopsRemaining !== null && alight.stopsRemaining > 0
      ? alight.stopsRemaining === 1
        ? "Falta 1 parada"
        : `Faltam ${alight.stopsRemaining} paradas`
      : null;

  const toggleAlightAlert = () => {
    const next = !alightAlertEnabled;
    saveOwnRide({ ...own, openAlert: next });
    if (next && alight.permission === "default") {
      void alight.requestPermission();
    }
  };

  const statusAnnouncement =
    state.kind === "missing"
      ? "Viagem encerrada."
      : ride?.status === "ended"
        ? "Viagem compartilhada encerrada."
        : state.kind === "failed"
          ? "Sem conexão com o servidor para atualizar a viagem."
          : "";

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
      if (failure instanceof HttpError && failure.status === 404) {
        close();
        return;
      }
      if (!mountedRef.current) return;
      setError(
        rideErrorMessage(failure, "Não foi possível encerrar a viagem agora."),
      );
      setConfirmingEnd(false);
      setBusy(false);
    }
  };

  const share = async () => {
    if (ride) onNotice(shareNotice[await shareRide(ride, own.shareToken)]);
  };

  // The alert opens the card: the text is what says where to get off.
  if (minimized && !alight.alertMessage) {
    const minutes =
      ride?.status === "active" ? minutesUntil(ride.arrivalAt, now) : null;
    const summary = done
      ? `Ônibus ${own.line} · encerrada`
      : minutes !== null
        ? `Ônibus ${own.line} · ${minutes} min`
        : `Ônibus ${own.line}${live ? " · ao vivo" : ""}`;
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        aria-label={`Expandir viagem compartilhada: ${summary}`}
        className={MINIMIZED_PILL}
      >
        <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
          {!done && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta opacity-75 motion-reduce:hidden" />
          )}
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full ${done ? "bg-muted-foreground/60" : "bg-cta"}`}
          />
        </span>
        <span className="truncate tabular-nums">{summary}</span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-foreground/75"
          aria-hidden
        />
      </button>
    );
  }

  return (
    <section className={CARD} aria-labelledby={headingId}>
      <span className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </span>

      <div className="flex items-start gap-2.5">
        <LineChip
          line={own.line}
          color={ride?.color ?? null}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id={headingId}
              className="text-base font-semibold leading-tight"
            >
              {done ? "Viagem encerrada" : "Sua viagem"}
            </h2>
            {(ride || done) && (
              <RideStatusPill active={live} label={done || live ? undefined : "Sem sinal ao vivo"} />
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-foreground/75 tabular-nums">
            Veículo {own.vehicleId}
            {ride?.headsign ? ` · Sentido ${ride.headsign}` : ""}
          </p>
        </div>
        {!done && (
          <button
            type="button"
            onClick={() => {
              setConfirmingEnd(false);
              setMinimized(true);
            }}
            className={RIDE_ICON_BUTTON}
            aria-label="Minimizar"
          >
            <ChevronUp className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>

      {state.kind === "loading" ? (
        <div
          className="mt-3 space-y-2"
          role="status"
          aria-label="Carregando a viagem"
        >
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

      {positionNote && (
        <p className="mt-1 text-xs text-foreground/75">{positionNote}</p>
      )}
      {stopsRemainingLabel && (
        <p className="mt-1.5 inline-flex items-center rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-foreground dark:bg-white/12">
          {stopsRemainingLabel}
        </p>
      )}

      {alight.alertMessage && (
        <div
          role="alert"
          className={`mt-2.5 flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold leading-snug ${
            alight.alertStage === "arrived"
              ? "border-emerald-700/35 bg-emerald-500/18 text-emerald-950 dark:border-emerald-300/35 dark:bg-emerald-400/18 dark:text-emerald-100"
              : alight.alertStage === "next" || alight.alertStage === "lost"
                ? "border-amber-700/45 bg-cta/30 text-foreground dark:border-cta/50 dark:bg-cta/25"
                : "border-amber-700/30 bg-amber-500/15 text-amber-950 dark:border-amber-300/30 dark:bg-amber-400/15 dark:text-amber-100"
          }`}
        >
          <BellRing className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{alight.alertMessage}</span>
          <button
            type="button"
            onClick={alight.dismissAlert}
            aria-label="Dispensar aviso de desembarque"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      {!done && <CrowdingReport vehicleId={own.vehicleId} now={now} />}

      {!done && ride?.alightStop && (
        <div className="mt-2.5">
          {push && <p className="mb-1.5 text-xs font-semibold">Aviso de desembarque</p>}
          <button
            type="button"
            aria-pressed={alightAlertEnabled}
            onClick={toggleAlightAlert}
            className={`glass-interactive flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              alightAlertEnabled
                ? "border-cta/50 bg-cta/20 text-foreground"
                : "border-foreground/15 bg-background/50 text-foreground hover:bg-background/75"
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {alightAlertEnabled ? (
                <BellRing className="h-4 w-4 shrink-0" aria-hidden />
              ) : (
                <Bell className="h-4 w-4 shrink-0" aria-hidden />
              )}
              <span>{push ? "Com o app aberto" : "Avisar com o app aberto"}</span>
            </span>
            <span className="text-[11px] font-medium text-foreground/75">
              {alightAlertEnabled
                ? alight.wakeLockActive
                  ? "Ativo · tela acesa"
                  : "Ativo"
                : "Desativado"}
            </span>
          </button>
          {push && (
            <button
              type="button"
              disabled={pushBusy || busy}
              onClick={togglePush}
              className={cn(
                RIDE_SECONDARY_BUTTON,
                "mt-1.5 w-full text-xs",
                pushOn && "border-cta/50 bg-cta/20",
              )}
            >
              <Smartphone className="h-4 w-4 shrink-0" aria-hidden />
              {pushBusy ? "Atualizando…" : pushOn
                ? "Cancelar aviso com a tela bloqueada"
                : "Avisar com a tela bloqueada"}
            </button>
          )}
          {push && pushOn && !alightAlertEnabled && (
            <p className="mt-1.5 text-xs text-foreground/75">
              O celular pode atrasar o aviso quando a tela fica muito tempo
              bloqueada. Para garantir, ligue também com o app aberto.
            </p>
          )}
          {pushError && (
            <p role="alert" className="mt-2 text-xs font-medium text-destructive">{pushError}</p>
          )}
        </div>
      )}

      {notice && !done && (
        <p
          role="status"
          aria-live="polite"
          className="mt-2.5 rounded-xl bg-foreground/[0.06] px-3 py-2 text-xs font-medium text-foreground dark:bg-white/[0.08]"
        >
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mt-2.5 rounded-xl bg-destructive/12 px-3 py-2 text-sm font-medium text-destructive"
        >
          {error}
        </p>
      )}

      {!done && confirmingEnd ? (
        <div className="mt-3.5 rounded-xl border border-destructive/30 bg-destructive/8 p-3">
          <p className="text-xs font-semibold leading-relaxed text-foreground">
            Encerrar esta viagem? Quem tem o link deixará de acompanhar o
            ônibus.
            {alertOn && " O aviso para descer também será desligado."}
          </p>
          <div className="mt-2.5 flex flex-col gap-2 min-[340px]:flex-row">
            <button
              type="button"
              onClick={finish}
              disabled={busy}
              className={RIDE_DANGER_BUTTON}
            >
              {busy ? "Encerrando…" : "Confirmar encerramento"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingEnd(false)}
              disabled={busy}
              className={RIDE_SECONDARY_BUTTON}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3.5 flex flex-col gap-2 min-[360px]:flex-row">
          {done ? (
            <button type="button" onClick={close} className={RIDE_PRIMARY_BUTTON}>
              Fechar
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={share}
                disabled={!ride || busy}
                className={RIDE_PRIMARY_BUTTON}
              >
                <Share2 className="h-4 w-4 shrink-0" aria-hidden />
                Compartilhar link
              </button>
              <button
                type="button"
                onClick={() => setConfirmingEnd(true)}
                disabled={busy}
                className={RIDE_SECONDARY_BUTTON}
              >
                Encerrar viagem
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
