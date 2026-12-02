"use client";

import { useSyncExternalStore } from "react";
import { Check } from "lucide-react";

const STORAGE_KEY = "antiwalk-guide:v1";
const CHANGE_EVENT = "antiwalk-guide:change";

let memoryFallbackVisible: boolean | null = null;

function subscribe(notify: () => void) {
  window.addEventListener(CHANGE_EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(CHANGE_EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

export function readGuideVisible(): boolean {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    memoryFallbackVisible = null;
    return value !== "1";
  } catch {
    return memoryFallbackVisible ?? true;
  }
}

function readGuideVisibleOnServer(): boolean {
  return false;
}

export function setGuideVisible(visible: boolean) {
  try {
    if (visible) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, "1");
    }
    memoryFallbackVisible = null;
  } catch {
    memoryFallbackVisible = visible;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useGuideVisible(): boolean {
  return useSyncExternalStore(subscribe, readGuideVisible, readGuideVisibleOnServer);
}

const STEPS = [
  "Busque uma linha ou endereço acima",
  "Toque em uma parada para ver horários",
  "Toque em um ônibus no mapa para compartilhar a viagem",
] as const;

export default function QuickGuide() {
  const visible = useGuideVisible();

  if (!visible) return null;

  return (
    <section
      aria-label="Como usar o Antiwalk"
      className="glass-card mt-4 rounded-[1.25rem] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Como começar</h3>
        <button
          type="button"
          onClick={() => setGuideVisible(false)}
          className="glass-pill glass-interactive inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Check className="h-3.5 w-3.5" aria-hidden />
          <span>Entendi</span>
        </button>
      </div>

      <ol className="mt-2.5 space-y-2 text-xs leading-snug text-foreground/90">
        {STEPS.map((step, index) => (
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
    </section>
  );
}
