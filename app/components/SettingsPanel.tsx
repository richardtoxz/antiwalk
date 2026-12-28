"use client";

import { useSyncExternalStore, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Box,
  Clock,
  Layers,
  MonitorSmartphone,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
  TrainFront,
  X,
  type LucideIcon,
} from "lucide-react";
import { clearSlow3D, isMarkedSlow, type BusRenderMode } from "@/lib/map/render-mode";
import { evaluateMetroClosing } from "@/lib/transport/metro-closing";
import { getJourneyNetworkStatus } from "@/lib/transport/mobility";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import type { MetroScheduleEntry, SocketConnectionState } from "@/lib/transport/types";
import { usePageVisible, useVisibleClock } from "@/lib/transport/visibility";
import { cn } from "@/lib/utils";
import InstallApp from "./InstallApp";
import { useTheme } from "./ThemeProvider";

type ThemeOptionId = "system" | "light" | "dark";

interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  hint: string;
  Icon: LucideIcon;
}

const THEME_OPTIONS: SegmentedOption<ThemeOptionId>[] = [
  { id: "system", label: "Auto", hint: "Segue o tema do aparelho", Icon: MonitorSmartphone },
  { id: "light", label: "Claro", hint: "Usa sempre o tema claro", Icon: Sun },
  { id: "dark", label: "Escuro", hint: "Usa sempre o tema escuro", Icon: Moon },
];

const BUS_RENDER_OPTIONS: SegmentedOption<BusRenderMode>[] = [
  { id: "auto", label: "Automático", hint: "Ajusta 3D ou 2D conforme o aparelho", Icon: Sparkles },
  { id: "full", label: "3D sempre", hint: "Mostra ônibus e paradas em 3D", Icon: Box },
  { id: "light", label: "Modo leve 2D", hint: "Desativa 3D e usa ícones leves", Icon: Layers },
];

const GUIDE_STEPS = [
  "Busque uma linha, estação ou endereço na barra acima",
  "Toque no botão de ônibus no mapa para ver paradas perto de você",
  "Toque em um ônibus em movimento para acompanhar e compartilhar a viagem",
] as const;

const BUS_MODE_EVENT = "antiwalk-bus-mode";

function subscribeBusModeEvent(notify: () => void) {
  window.addEventListener(BUS_MODE_EVENT, notify);
  return () => window.removeEventListener(BUS_MODE_EVENT, notify);
}

const readSlow3D = () => isMarkedSlow();
const readSlow3DOnServer = () => false;

const TIME_PATTERN = /^\d{2}:\d{2}$/;

export function formatMetroOperation(status?: MetroScheduleEntry): string {
  if (!status || typeof status !== "object") return "Horário indisponível";
  if (status.st_paralisado === "s") return "Operação paralisada";
  const start = typeof status.ds_hora_inicio === "string" ? status.ds_hora_inicio.trim().slice(0, 5) : "";
  const end = typeof status.ds_hora_fim === "string" ? status.ds_hora_fim.trim().slice(0, 5) : "";
  if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)) {
    return "Horário indisponível";
  }
  return `${start} – ${end}`;
}

function getSocketStatusMeta(disconnected: boolean, socketState: SocketConnectionState) {
  if (disconnected) return { label: "Sem conexão", dotClass: "bg-destructive" };
  switch (socketState) {
    case "open":
      return { label: "Conectado", dotClass: "bg-cta" };
    case "connecting":
      return { label: "Conectando…", dotClass: "bg-foreground/55" };
    case "reconnecting":
      return { label: "Reconectando…", dotClass: "bg-amber-600 dark:bg-amber-400" };
    case "error":
      return { label: "Erro na conexão", dotClass: "bg-destructive" };
    case "closed":
      return { label: "Desconectado", dotClass: "bg-foreground/45" };
    case "idle":
    default:
      return { label: "Em espera", dotClass: "bg-foreground/40" };
  }
}

function SegmentedRadioGroup<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (next: T) => void;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = options.findIndex((option) => option.id === value);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    onChange(options[nextIndex].id);
    const radios = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios[nextIndex]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className="grid grid-cols-3 gap-1 rounded-[1.1rem] bg-foreground/[0.06] p-1 dark:bg-white/[0.07]"
    >
      {options.map(({ id, label, Icon }) => {
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(id)}
            className={cn(
              "glass-interactive flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-[0.85rem] px-1.5 text-xs leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "bg-white/85 font-semibold text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] ring-1 ring-foreground/10 dark:bg-white/16 dark:text-foreground dark:shadow-[0_2px_12px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.2)] dark:ring-white/18"
                : "font-medium text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface SettingsPanelProps {
  metroStatus?: MetroScheduleEntry;
  socketState: SocketConnectionState;
  disconnected: boolean;
  busMode?: BusRenderMode;
  onBusModeChange?: (mode: BusRenderMode) => void;
  uses3D?: boolean;
  slow3DActive?: boolean;
  onResetSlow3D?: () => void;
  onClose?: () => void;
}

export default function SettingsPanel({
  metroStatus,
  socketState,
  disconnected,
  busMode = "auto",
  onBusModeChange,
  uses3D = false,
  slow3DActive,
  onResetSlow3D,
  onClose,
}: SettingsPanelProps) {
  const { theme, setTheme } = useTheme();
  const storedSlow3D = useSyncExternalStore(subscribeBusModeEvent, readSlow3D, readSlow3DOnServer);
  const isSlow3DActive = slow3DActive ?? storedSlow3D;
  const now = useVisibleClock(30_000);
  const visible = usePageVisible();
  const metroClosing = now > 0 ? evaluateMetroClosing(metroStatus, now) : null;

  const networkStatusQuery = useQuery({
    queryKey: transportQueryKeys.journey.status(),
    queryFn: ({ signal }) => getJourneyNetworkStatus(signal),
    enabled: visible && !disconnected,
    staleTime: 60_000,
    retry: 1,
  });
  const coverage = networkStatusQuery.data;
  const coverageDotClass = disconnected || networkStatusQuery.isError
    ? "bg-destructive"
    : !coverage
      ? "bg-foreground/40"
      : coverage.stale || (coverage.total > 0 && coverage.indexed < coverage.total)
        ? "bg-amber-600 dark:bg-amber-400"
        : coverage.total > 0
          ? "bg-emerald-600 dark:bg-emerald-400"
          : "bg-foreground/45";
  const coverageLabel = disconnected
    ? "Sem conexão"
    : networkStatusQuery.isLoading
      ? "Verificando…"
      : networkStatusQuery.isError || !coverage
        ? "Indisponível"
        : coverage.total > 0
          ? `${coverage.indexed} / ${coverage.total} linhas`
          : "Sem linhas indexadas";

  const activeThemeOption = THEME_OPTIONS.find((option) => option.id === theme) ?? THEME_OPTIONS[0];
  const activeBusModeOption = BUS_RENDER_OPTIONS.find((option) => option.id === busMode) ?? BUS_RENDER_OPTIONS[0];
  const socketStatus = getSocketStatusMeta(disconnected, socketState);

  const handleResetSlow3D = () => {
    if (onResetSlow3D) {
      onResetSlow3D();
    } else {
      clearSlow3D();
      window.dispatchEvent(new Event(BUS_MODE_EVENT));
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold leading-tight text-foreground">Configurações</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="touch-target glass-pill glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>

      <section className="mt-4" aria-label="Aparência">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Aparência</h3>
        <div className="glass-card rounded-[1.25rem] p-3">
          <div className="mb-2.5 flex items-baseline justify-between gap-2 px-0.5">
            <span className="text-sm font-semibold text-foreground">Tema</span>
            <span className="text-xs text-foreground/75">{activeThemeOption.hint}</span>
          </div>
          <SegmentedRadioGroup
            ariaLabel="Tema"
            value={theme}
            options={THEME_OPTIONS}
            onChange={setTheme}
          />
        </div>
      </section>

      {onBusModeChange && (
        <section className="mt-5" aria-label="Mapa e desempenho">
          <h3 className="mb-2 text-xs font-semibold text-foreground/75">Mapa e desempenho</h3>
          <div className="glass-card rounded-[1.25rem] p-3">
            <div className="mb-2.5 flex items-baseline justify-between gap-2 px-0.5">
              <span className="text-sm font-semibold text-foreground">Ônibus no mapa</span>
              <span className="truncate text-xs text-foreground/75">{activeBusModeOption.hint}</span>
            </div>
            <SegmentedRadioGroup
              ariaLabel="Modo de exibição dos ônibus no mapa"
              value={busMode}
              options={BUS_RENDER_OPTIONS}
              onChange={onBusModeChange}
            />
            <p className="mt-2.5 px-0.5 text-xs leading-relaxed text-foreground/75">
              {uses3D
                ? "Usando modelos 3D. Aproxime o mapa para ver os ônibus e as paradas em detalhes."
                : busMode === "light"
                  ? "Modo leve 2D ativado: modelos 3D desativados no mapa."
                  : busMode === "full"
                    ? "Este aparelho não oferece suporte a WebGL2 para 3D. Usando ícones leves."
                    : isSlow3DActive
                      ? "O 3D automático foi pausado neste aparelho após queda de desempenho."
                      : "Usando ícones leves adaptados para este aparelho."}
            </p>
            {isSlow3DActive && (
              <button
                type="button"
                onClick={handleResetSlow3D}
                className="glass-pill glass-interactive mt-2.5 inline-flex min-h-11 w-full items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>Reativar 3D automático</span>
              </button>
            )}
          </div>
        </section>
      )}

      <section className="mt-5" aria-label="Ajuda">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Como usar</h3>
        <div className="glass-card rounded-[1.25rem] p-3.5">
          <ol className="space-y-2.5 text-xs leading-snug text-foreground/90">
            {GUIDE_STEPS.map((step, index) => (
              <li key={step} className="flex items-start gap-2.5">
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cta text-[11px] font-bold tabular-nums text-cta-foreground"
                  aria-hidden
                >
                  {index + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mt-5" aria-label="Serviço e aplicativo">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Serviço e aplicativo</h3>
        <div className="glass-card space-y-3 rounded-[1.25rem] p-3.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.08] text-foreground dark:bg-white/[0.1]">
                <TrainFront className="h-4 w-4" aria-hidden />
              </span>
              <span className="font-semibold text-foreground">Metrô DF</span>
            </div>
            <span
              className={cn(
                "glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium",
                metroStatus?.st_paralisado === "s" ? "text-destructive" : "text-foreground",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  metroStatus?.st_paralisado === "s"
                    ? "bg-destructive"
                    : metroStatus
                      ? "bg-emerald-600 dark:bg-emerald-400"
                      : "bg-foreground/40",
                )}
                aria-hidden
              />
              <span>{formatMetroOperation(metroStatus)}</span>
            </span>
          </div>

          {metroClosing?.status === "closing-soon" && metroClosing.label && (
            <p
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-700/30 bg-amber-500/15 px-3 py-1 text-xs font-semibold tabular-nums text-amber-950 dark:border-amber-300/30 dark:bg-amber-400/15 dark:text-amber-200"
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{metroClosing.label}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
            <span className="text-xs font-medium text-foreground/75">Dados ao vivo</span>
            <span
              role="status"
              className="glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-foreground"
            >
              <span className={cn("h-2 w-2 rounded-full", socketStatus.dotClass)} aria-hidden />
              <span>{socketStatus.label}</span>
            </span>
          </div>

          <div className="border-t border-border/60 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground/75">Base de rotas</span>
              <span
                role="status"
                className="glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium tabular-nums text-foreground"
              >
                <span className={cn("h-2 w-2 rounded-full", coverageDotClass)} aria-hidden />
                <span>{coverageLabel}</span>
              </span>
            </div>
            {coverage && (coverage.stale || coverage.failed > 0) && (
              <p className="mt-1.5 text-[11px] leading-snug text-foreground/70 tabular-nums">
                {coverage.stale ? "Base em atualização" : ""}
                {coverage.stale && coverage.failed > 0 ? " · " : ""}
                {coverage.failed > 0
                  ? `${coverage.failed} ${coverage.failed === 1 ? "linha sem resposta" : "linhas sem resposta"}`
                  : ""}
              </p>
            )}
          </div>
        </div>

        <InstallApp />
      </section>
    </div>
  );
}
