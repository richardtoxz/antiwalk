"use client";

import { AlertCircle, Check, Clock, Radio, Share2, Star, TrainFront } from "lucide-react";
import { stationSelection, type ToggleFavoriteResult } from "@/lib/navigation/favorites";
import { stationAlerts } from "@/lib/transport/alerts";
import { evaluateMetroClosing } from "@/lib/transport/metro-closing";
import type {
  MetroRealtimeMode,
  MetroScheduleEntry,
  MetroStation,
  MetroTrainsResponse,
  SearchSelection,
} from "@/lib/transport/types";
import { useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import { ServiceAlertsSection } from "../ServiceAlerts";
import { formatMetroOperation } from "../SettingsPanel";
import MetroStationAccess from "./MetroStationAccess";
import { useTransientStatus } from "./useTransientStatus";

function getRealtimeModeLabel(mode: MetroRealtimeMode): string {
  if (mode === "ws") return "Previsões ao vivo conectadas";
  if (mode === "polling") return "Atualizando previsões";
  return "Aguardando previsões";
}

function MetroLoadingSkeleton() {
  return (
    <div className="mt-4 space-y-2.5" role="status">
      {[0, 1, 2].map((i) => (
        <div key={i} className="glass-card flex min-h-14 items-center justify-between gap-3 rounded-[1.25rem] p-3.5">
          <div className="flex-1 space-y-1.5">
            <div className="skeleton-shimmer h-4 w-40 rounded-md" aria-hidden />
            <div className="skeleton-shimmer h-3 w-28 rounded-md" aria-hidden />
          </div>
          <div className="skeleton-shimmer h-7 w-16 shrink-0 rounded-full" aria-hidden />
        </div>
      ))}
      <span className="sr-only">Carregando chegadas…</span>
    </div>
  );
}

export interface MetroStationDetailViewProps {
  selectedStationCode: string;
  selectedStation?: MetroStation;
  isStationsLoading?: boolean;
  selectedPlatform: string | null;
  onSelectPlatform: (platform: string) => void;
  metroTrains?: MetroTrainsResponse;
  metroStatus?: MetroScheduleEntry;
  metroRealtimeMode: MetroRealtimeMode;
  isMetroLoading: boolean;
  metroError: string | null;
  disconnected: boolean;
  isFavorite: boolean;
  onToggleFavorite?: (item: SearchSelection) => ToggleFavoriteResult | void;
  onShare?: () => Promise<"shared" | "copied" | "failed">;
  onCloseStation: () => void;
  onFocusLocation?: (lat: number, lng: number) => void;
  now?: number;
}

export default function MetroStationDetailView({
  selectedStationCode,
  selectedStation,
  isStationsLoading = false,
  selectedPlatform,
  onSelectPlatform,
  metroTrains,
  metroStatus,
  metroRealtimeMode,
  isMetroLoading,
  metroError: metroErrorProp,
  disconnected,
  isFavorite,
  onToggleFavorite,
  onShare,
  onCloseStation,
  onFocusLocation,
  now: nowProp,
}: MetroStationDetailViewProps) {
  const clockNow = useVisibleClock();
  const now = nowProp ?? clockNow;
  const { message: actionStatus, announce: announceStatus } = useTransientStatus();

  const isStaleTrains =
    Boolean(metroTrains?.fetchedAt) &&
    Number.isFinite(Date.parse(metroTrains!.fetchedAt!)) &&
    now - Date.parse(metroTrains!.fetchedAt!) > 45000;

  const effectiveMetroError =
    metroErrorProp ?? (isStaleTrains ? "Previsões antigas. Aguardando uma atualização." : null);

  if (!isStationsLoading && !selectedStation) {
    return (
      <div className="glass-card rounded-[1.25rem] p-4" role="status">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
            <TrainFront className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold leading-snug text-foreground">Estação não encontrada</h2>
            <p className="mt-1 text-xs leading-relaxed text-foreground/75">
              Não encontramos uma estação do Metrô DF com o código &ldquo;{selectedStationCode}&rdquo;. Confira o link ou
              busque o nome da estação na barra acima.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseStation}
          className="glass-pill glass-interactive mt-3.5 flex min-h-11 w-full items-center justify-center px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Fechar
        </button>
      </div>
    );
  }

  const handleToggleFavorite = () => {
    if (!onToggleFavorite) return;
    const item = stationSelection(selectedStationCode, selectedStation?.nome, selectedStation?.linha);
    const result = onToggleFavorite(item);
    if (result && typeof result === "object") {
      if (!result.persisted) {
        announceStatus(
          result.saved
            ? "Salvo apenas nesta sessão (armazenamento indisponível)"
            : "Removido apenas nesta sessão",
        );
      } else if (result.saved && result.evicted) {
        announceStatus(`Salvo nos favoritos (${result.evicted.title} saiu da lista)`);
      } else {
        announceStatus(result.saved ? "Salvo nos favoritos" : "Removido dos favoritos");
      }
      return;
    }
    announceStatus(isFavorite ? "Removido dos favoritos" : "Salvo nos favoritos");
  };

  const handleShare = async () => {
    if (!onShare) return;
    const result = await onShare();
    if (result === "copied") announceStatus("Link copiado!");
    else if (result === "failed") announceStatus("Não foi possível copiar o link");
  };

  const lineBadgeColor =
    selectedStation?.linha === "Ceilândia"
      ? "bg-[#ff6b09]/18 text-[#9a3b00] dark:text-[#ff9b57]"
      : selectedStation?.linha === "Samambaia"
        ? "bg-[#00b074]/18 text-[#006844] dark:text-[#4fe0a7]"
        : "bg-foreground/[0.08] text-foreground/85 dark:bg-white/[0.12]";

  const platforms = selectedStation ? Object.entries(selectedStation.plataformas) : [];
  const isLiveWs = !disconnected && metroRealtimeMode === "ws";
  const metroClosing = now > 0 ? evaluateMetroClosing(metroStatus, now) : null;

  return (
    <div>
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
          <TrainFront className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-[1_1_5rem]">
          <h2 className="text-base font-semibold leading-snug text-foreground">
            {selectedStation?.nome ?? selectedStationCode}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold", lineBadgeColor)}>
              Linha {selectedStation?.linha ?? "Metrô DF"}
            </span>
            <span className="text-xs text-foreground/75">{formatMetroOperation(metroStatus)}</span>
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {onToggleFavorite && (
            <button
              type="button"
              onClick={handleToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? "Remover dos favoritos" : "Salvar nos favoritos"}
              className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Star
                className={cn("h-5 w-5", isFavorite && "fill-current text-amber-700 dark:text-cta")}
                aria-hidden
              />
            </button>
          )}
          {onShare && (
            <button
              type="button"
              onClick={handleShare}
              aria-label="Compartilhar"
              className="touch-target glass-pill glass-interactive flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Share2 className="h-5 w-5" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {metroClosing?.status === "closing-soon" && metroClosing.label && (
        <p
          role="status"
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-amber-700/30 bg-amber-500/15 px-3 py-1 text-xs font-semibold tabular-nums text-amber-950 dark:border-amber-300/30 dark:bg-amber-400/15 dark:text-amber-200"
        >
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{metroClosing.label}</span>
        </p>
      )}

      {actionStatus && (
        <p
          role="status"
          aria-live="polite"
          className="glass-pill mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-foreground"
        >
          <Check className="h-3.5 w-3.5 text-amber-900 dark:text-cta" aria-hidden />
          <span>{actionStatus}</span>
        </p>
      )}

      {platforms.length > 0 && (
        <div className="glass-card mt-3.5 rounded-[1.25rem] p-3" role="group" aria-label="Escolha o sentido da plataforma">
          <p className="mb-2 text-xs font-semibold text-foreground/75">Escolha o sentido da plataforma</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {platforms.map(([platform, sentido]) => {
              const active = selectedPlatform === platform;
              return (
                <button
                  key={platform}
                  type="button"
                  onClick={() => onSelectPlatform(platform)}
                  aria-pressed={active}
                  className={cn(
                    "glass-interactive min-h-12 rounded-xl border px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-foreground bg-foreground text-background shadow-xs"
                      : "border-border/70 text-foreground hover:bg-accent/60",
                  )}
                >
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide opacity-80">
                    <span>Plat. {platform}</span>
                    {active && <span className="h-1.5 w-1.5 rounded-full bg-cta" aria-hidden />}
                  </span>
                  <span className="mt-0.5 block truncate text-sm font-semibold">{sentido}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <ServiceAlertsSection select={(alerts) => stationAlerts(alerts, selectedStationCode, selectedPlatform)} />

      <div role="status" className="mt-3 flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold",
            isLiveWs ? "bg-cta/20 text-foreground" : "glass-pill font-medium text-foreground/80",
          )}
        >
          {isLiveWs ? (
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cta opacity-75 motion-reduce:hidden" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-cta" />
            </span>
          ) : (
            <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden />
          )}
          <span>{disconnected ? "Previsões ao vivo indisponíveis" : getRealtimeModeLabel(metroRealtimeMode)}</span>
        </span>
      </div>

      {(isMetroLoading || isStationsLoading) && <MetroLoadingSkeleton />}

      {effectiveMetroError && !disconnected && (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[1.25rem] border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{effectiveMetroError}</span>
        </p>
      )}

      {!isMetroLoading && !effectiveMetroError && metroTrains && (
        <section className="mt-5" aria-label="Próximos trens">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="text-xs font-semibold text-foreground/75">Próximos trens</h3>
            <span className="text-xs font-medium text-foreground/75">{metroTrains.status_operacional}</span>
          </div>
          {metroTrains.trens.length === 0 ? (
            <div className="glass-card space-y-2 rounded-[1.25rem] p-3.5 text-sm text-foreground/80">
              <p>
                {metroTrains.status_operacional === "Fechado"
                  ? `O metrô está fechado agora.${metroStatus ? ` Hoje: ${formatMetroOperation(metroStatus)}.` : ""}`
                  : "Sem trens previstos no momento para esta plataforma."}
              </p>
              {metroTrains.mensagem_api && (
                <p className="text-xs">
                  <strong className="font-semibold">Aviso do Metrô-DF:</strong>{" "}
                  {metroTrains.mensagem_api.replace(/^\s*Prezad[^:]*:\s*/i, "")}
                </p>
              )}
            </div>
          ) : (
            <ul className="space-y-2">
              {metroTrains.trens
                .slice()
                .sort((a, b) => a.chegada_em_minutos - b.chegada_em_minutos)
                .map((train) => {
                  const arrivingNow = train.chegada_em_minutos === 0;
                  return (
                    <li
                      key={`${train.id_trem}-${train.chegada_em_minutos}`}
                      className="glass-card flex min-h-14 items-center justify-between gap-3 rounded-[1.25rem] px-3.5 py-2.5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-foreground">
                          {train.destino_final}
                        </span>
                        <span className="block truncate text-xs text-foreground/75">{train.sentido}</span>
                      </span>
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold tabular-nums",
                          arrivingNow
                            ? "bg-cta text-cta-foreground"
                            : "glass-pill text-amber-900 dark:text-cta",
                        )}
                      >
                        {arrivingNow && (
                          <span className="h-1.5 w-1.5 rounded-full bg-cta-foreground" aria-hidden />
                        )}
                        <span>{arrivingNow ? "Na estação" : `${train.chegada_em_minutos} min`}</span>
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      )}

      {selectedStation && <MetroStationAccess station={selectedStation} onFocusLocation={onFocusLocation} />}
    </div>
  );
}
