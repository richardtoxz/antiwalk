"use client";

import { TrainFront, X } from "lucide-react";
import type { BusRenderMode } from "@/lib/map/render-mode";
import type { MetroScheduleEntry, SocketConnectionState } from "@/lib/transport/types";
import { cn } from "@/lib/utils";
import InstallApp from "./InstallApp";
import { setGuideVisible, useGuideVisible } from "./QuickGuide";
import { useTheme } from "./ThemeProvider";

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
  const { theme, resolvedTheme, setTheme } = useTheme();
  const guideVisible = useGuideVisible();

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold leading-tight text-foreground">Configurações</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="touch-target glass-pill glass-interactive flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>

      <section className="mt-4" aria-label="Aparência">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Aparência</h3>
        <div className="glass-card divide-y divide-border/60 overflow-hidden rounded-[1.25rem]">
          <SwitchRow
            label="Modo escuro"
            description="Usa fundo escuro nos painéis e no mapa"
            checked={resolvedTheme === "dark"}
            onCheckedChange={(next) => setTheme(next ? "dark" : "light")}
          />
          <SwitchRow
            label="Seguir tema do aparelho"
            description="Alterna claro e escuro conforme o sistema"
            checked={theme === "system"}
            onCheckedChange={(next) => setTheme(next ? "system" : resolvedTheme)}
          />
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
              label="Modo econômico"
              description="Economiza bateria usando ícones leves"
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
                  ? "Usando ícones leves para economizar bateria e dados móveis."
                  : busMode === "full"
                    ? "Este aparelho não oferece suporte a 3D. Usando ícones leves."
                    : "Usando ícones leves adaptados para este aparelho."}
            </p>
          </div>
        </section>
      )}

      <section className="mt-5" aria-label="Ajuda">
        <h3 className="mb-2 text-xs font-semibold text-foreground/75">Ajuda</h3>
        <div className="glass-card overflow-hidden rounded-[1.25rem]">
          <SwitchRow
            label="Guia rápido na tela inicial"
            description="Exibe o passo a passo de uso ao explorar"
            checked={guideVisible}
            onCheckedChange={setGuideVisible}
          />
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
