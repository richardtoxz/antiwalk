"use client";

import type { KeyboardEvent } from "react";
import { MonitorSmartphone, Moon, Sun, TrainFront, X, type LucideIcon } from "lucide-react";
import type { BusRenderMode } from "@/lib/map/render-mode";
import type { MetroScheduleEntry, SocketConnectionState } from "@/lib/transport/types";
import { cn } from "@/lib/utils";
import InstallApp from "./InstallApp";
import { useTheme } from "./ThemeProvider";

type ThemeOptionId = "system" | "light" | "dark";

const THEME_OPTIONS: {
  id: ThemeOptionId;
  label: string;
  hint: string;
  Icon: LucideIcon;
}[] = [
  { id: "system", label: "Auto", hint: "Segue o tema do aparelho", Icon: MonitorSmartphone },
  { id: "light", label: "Claro", hint: "Usa sempre o tema claro", Icon: Sun },
  { id: "dark", label: "Escuro", hint: "Usa sempre o tema escuro", Icon: Moon },
];

const GUIDE_STEPS = [
  "Busque uma linha, estação ou endereço na barra acima",
  "Toque no botão de ônibus no mapa para ver paradas perto de você",
  "Toque em um ônibus em movimento para acompanhar e compartilhar a viagem",
] as const;

export function formatMetroOperation(status?: MetroScheduleEntry): string {
  if (!status) return "Horário indisponível";
  if (status.st_paralisado === "s") return "Operação paralisada";
  return `${status.ds_hora_inicio.slice(0, 5)} – ${status.ds_hora_fim.slice(0, 5)}`;
}

function SwitchRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-state={checked ? "checked" : "unchecked"}
      onClick={() => onCheckedChange(!checked)}
      className="group flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] dark:hover:bg-white/[0.05] dark:active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-snug text-foreground">{label}</span>
        <span className="mt-0.5 block text-xs leading-snug text-foreground/75">{description}</span>
      </span>
      <span
        aria-hidden="true"
        data-state={checked ? "checked" : "unchecked"}
        className="glass-switch shrink-0"
      >
        <span className="glass-switch-thumb" />
      </span>
    </button>
  );
}

export interface SettingsPanelProps {
  metroStatus?: MetroScheduleEntry;
  socketState: SocketConnectionState;
  disconnected: boolean;
  busMode?: BusRenderMode;
  onBusModeChange?: (mode: BusRenderMode) => void;
  uses3D?: boolean;
  onClose?: () => void;
}

export default function SettingsPanel({
  metroStatus,
  socketState,
  disconnected,
  busMode = "auto",
  onBusModeChange,
  uses3D = false,
  onClose,
}: SettingsPanelProps) {
  const { theme, setTheme } = useTheme();
  const activeThemeOption = THEME_OPTIONS.find((option) => option.id === theme) ?? THEME_OPTIONS[0];

  const handleThemeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = THEME_OPTIONS.findIndex((option) => option.id === theme);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % THEME_OPTIONS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = THEME_OPTIONS.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    setTheme(THEME_OPTIONS[nextIndex].id);
    const radios = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios[nextIndex]?.focus();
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
            <span className="text-xs text-foreground/75">
              {activeThemeOption.hint}
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label="Tema"
            onKeyDown={handleThemeKeyDown}
            className="grid grid-cols-3 gap-1 rounded-[1.1rem] bg-foreground/[0.06] p-1 dark:bg-white/[0.07]"
          >
            {THEME_OPTIONS.map(({ id, label, Icon }) => {
              const selected = theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTheme(id)}
                  className={cn(
                    "glass-interactive flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-[0.85rem] px-2 text-xs leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "bg-white/85 font-semibold text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] ring-1 ring-foreground/10 dark:bg-white/16 dark:text-foreground dark:shadow-[0_2px_12px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.2)] dark:ring-white/18"
                      : "font-medium text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {onBusModeChange && (
        <section className="mt-5" aria-label="Mapa e desempenho">
          <h3 className="mb-2 text-xs font-semibold text-foreground/75">Mapa e desempenho</h3>
          <div className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
            <SwitchRow
              label="Ônibus em 3D no mapa"
              description="Mostra ônibus e paradas em 3D ao aproximar"
              checked={busMode === "full"}
              onCheckedChange={(next) => onBusModeChange(next ? "full" : "auto")}
            />
            <SwitchRow
              label="Modo leve"
              description="Desativa 3D"
              checked={busMode === "light"}
              onCheckedChange={(next) => onBusModeChange(next ? "light" : "auto")}
            />
            <SwitchRow
              label="Escolha automática"
              description="Ajusta 3D ou ícones leves automaticamente"
              checked={busMode === "auto"}
              onCheckedChange={(next) => onBusModeChange(next ? "auto" : "light")}
            />
            <p className="px-3.5 py-2.5 text-xs leading-relaxed text-foreground/75" suppressHydrationWarning>
              {uses3D
                ? "Usando modelos 3D. Aproxime o mapa para ver os ônibus e as paradas em detalhes."
                : busMode === "light"
                  ? "Modo leve ativado: 3D desativado no mapa."
                  : busMode === "full"
                    ? "Este aparelho não oferece suporte a 3D. Usando ícones leves."
                    : "Usando ícones leves adaptados para este aparelho."}
            </p>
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
                metroStatus?.st_paralisado === "s" ? "text-destructive" : "text-foreground"
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  metroStatus?.st_paralisado === "s"
                    ? "bg-destructive"
                    : metroStatus
                      ? "bg-emerald-600 dark:bg-emerald-400"
                      : "bg-foreground/40"
                )}
                aria-hidden
              />
              <span>{formatMetroOperation(metroStatus)}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
            <span className="text-xs font-medium text-foreground/75">Dados ao vivo</span>
            <span
              role="status"
              className="glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-foreground"
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  disconnected
                    ? "bg-destructive"
                    : socketState === "open"
                      ? "bg-cta"
                      : "bg-foreground/45"
                )}
                aria-hidden
              />
              <span>
                {disconnected
                  ? "Sem conexão"
                  : socketState === "open"
                    ? "Conectado"
                    : "Reconectando…"}
              </span>
            </span>
          </div>
        </div>

        <InstallApp />
      </section>
    </div>
  );
}
