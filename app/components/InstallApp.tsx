"use client";

import { useState, useSyncExternalStore } from "react";
import { Download, Share, SquarePlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  dismissInstall,
  promptInstall,
  readInstallState,
  readInstallStateOnServer,
  subscribeInstallState,
  wasDismissedRecently,
} from "@/lib/pwa/install";

const readDismissed = () => wasDismissedRecently();

/** Suggests installing the app on the home screen, the way the current browser allows it. */
export default function InstallApp({ className }: { className?: string }) {
  const state = useSyncExternalStore(subscribeInstallState, readInstallState, readInstallStateOnServer);
  const dismissed = useSyncExternalStore(subscribeInstallState, readDismissed, () => true);
  const [showSteps, setShowSteps] = useState(false);

  if (state.kind === "installed" || state.kind === "unavailable" || dismissed) return null;

  return (
    <section aria-label="Instalar o aplicativo" className={cn("glass-card mt-5 p-4", className)}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
          <Download className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-foreground">Use como aplicativo</p>
          <p className="mt-0.5 text-xs leading-relaxed text-foreground/80">
            Abra direto da tela inicial do celular, em tela cheia, sem precisar buscar no navegador.
          </p>
        </div>
        <button
          type="button"
          onClick={dismissInstall}
          aria-label="Agora não"
          title="Agora não"
          className="glass-interactive -mr-1.5 -mt-1.5 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-foreground/75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {state.kind === "prompt" && (
        <button
          type="button"
          onClick={() => void promptInstall()}
          className="glass-interactive mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Download className="h-4 w-4" aria-hidden />
          Instalar aplicativo
        </button>
      )}

      {state.kind === "ios" && (
        showSteps ? (
          <ol className="mt-3.5 space-y-2.5 border-t border-foreground/12 pt-3 text-sm leading-snug text-foreground">
            <li className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground tabular-nums">
                1
              </span>
              <span className="pt-0.5">
                Toque em <strong>Compartilhar</strong> <Share className="inline h-4 w-4 align-text-bottom" aria-hidden /> na barra do Safari.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground tabular-nums">
                2
              </span>
              <span className="pt-0.5">
                Escolha <SquarePlus className="inline h-4 w-4 align-text-bottom" aria-hidden /> <strong>Adicionar à Tela de Início</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground tabular-nums">
                3
              </span>
              <span className="pt-0.5">
                Toque em <strong>Adicionar</strong> no canto superior da tela.
              </span>
            </li>
          </ol>
        ) : (
          <button
            type="button"
            onClick={() => setShowSteps(true)}
            className="glass-interactive mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Como instalar no iPhone
          </button>
        )
      )}
    </section>
  );
}
