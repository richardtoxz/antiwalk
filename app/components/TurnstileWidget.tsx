"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTheme } from "./ThemeProvider";

const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_SITEKEY = process.env.NEXT_PUBLIC_TURNSTILE_SITEKEY || "";
const SCRIPT_LOAD_TIMEOUT_MS = 15_000;
/** With no answer and nothing for the passenger to do, it is not coming. */
const ANSWER_TIMEOUT_MS = 20_000;

export const TURNSTILE_ENABLED = Boolean(TURNSTILE_SITEKEY);

type TurnstileWidgetId = string;
interface TurnstileRenderOptions {
  sitekey: string;
  action: string;
  theme?: "light" | "dark" | "auto";
  appearance?: "always" | "execute" | "interaction-only";
  language?: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  "before-interactive-callback"?: () => void;
  "after-interactive-callback"?: () => void;
}
interface TurnstileGlobal {
  render: (
    container: HTMLElement,
    options: TurnstileRenderOptions,
  ) => TurnstileWidgetId;
  reset: (widgetId: TurnstileWidgetId) => void;
  remove: (widgetId: TurnstileWidgetId) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileGlobal;
  }
}

let scriptPromise: Promise<TurnstileGlobal> | null = null;

function safeRemoveWidget(widgetId: TurnstileWidgetId | null): void {
  if (widgetId === null || typeof window === "undefined" || !window.turnstile) {
    return;
  }
  try {
    window.turnstile.remove(widgetId);
  } catch {
    // Ignore stale widget removal errors when DOM or script tore down early.
  }
}

function safeResetWidget(widgetId: TurnstileWidgetId | null): boolean {
  if (widgetId === null || typeof window === "undefined" || !window.turnstile) {
    return false;
  }
  try {
    window.turnstile.reset(widgetId);
    return true;
  } catch {
    return false;
  }
}

function loadTurnstile(): Promise<TurnstileGlobal> {
  if (typeof window === "undefined") {
    return Promise.reject(
      new Error("Verificação de segurança indisponível fora do navegador."),
    );
  }
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    // Remove any dead script element left over from an earlier failed load.
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_URL}"]`,
    );
    existing?.remove();

    const script = document.createElement("script");
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      script.remove();
      scriptPromise = null;
      reject(new Error(message));
    };

    const onLoad = () => {
      if (settled) return;
      if (window.turnstile) {
        settled = true;
        cleanup();
        resolve(window.turnstile);
      } else {
        fail("A verificação de segurança não inicializou. Tente novamente.");
      }
    };

    const onError = () => {
      fail("Falha ao carregar a verificação de segurança. Confira sua conexão.");
    };

    const timeoutId = window.setTimeout(() => {
      fail("A verificação de segurança demorou para responder. Tente novamente.");
    }, SCRIPT_LOAD_TIMEOUT_MS);

    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export interface TurnstileWidgetProps {
  action: string;
  onToken: (token: string) => void;
  resetKey: number;
  /** Whoever shows the widget still has no token. */
  waiting: boolean;
  onStatus?: (status: TurnstileStatus) => void;
}

/** Working by itself, needing a tap from the passenger, or stopped until they try again. */
export type TurnstileStatus = "working" | "tap" | "failed";

export default function TurnstileWidget({
  action,
  onToken,
  resetKey,
  waiting,
  onStatus,
}: TurnstileWidgetProps) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<TurnstileWidgetId | null>(null);
  const onTokenRef = useRef(onToken);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsTap, setNeedsTap] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  const status: TurnstileStatus = errorMessage ? "failed" : needsTap ? "tap" : "working";
  useEffect(() => onStatus?.(status), [onStatus, status]);

  useEffect(() => {
    if (!TURNSTILE_ENABLED || !waiting || status !== "working") return;
    const timer = setTimeout(
      () => setErrorMessage("A verificação de segurança demorou para responder. Tente novamente."),
      ANSWER_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [waiting, status, retryCount]);

  useEffect(() => {
    if (!TURNSTILE_ENABLED) return;
    let cancelled = false;

    const reportFailure = (message: string) => {
      if (cancelled) return;
      onTokenRef.current("");
      setErrorMessage(message);
    };

    loadTurnstile()
      .then((api) => {
        if (cancelled || !containerRef.current || widgetIdRef.current !== null) {
          return;
        }
        try {
          setErrorMessage(null);
          widgetIdRef.current = api.render(containerRef.current, {
            sitekey: TURNSTILE_SITEKEY,
            action,
            theme: resolvedTheme,
            appearance: "interaction-only",
            language: "pt-br",
            callback: (token) => {
              if (cancelled) return;
              setErrorMessage(null);
              onTokenRef.current(token);
            },
            "expired-callback": () => {
              if (cancelled) return;
              onTokenRef.current("");
            },
            "error-callback": () => {
              reportFailure(
                "Não foi possível concluir a verificação de segurança. Tente novamente.",
              );
            },
            "before-interactive-callback": () => {
              if (cancelled) return;
              setErrorMessage(null);
              setNeedsTap(true);
            },
            "after-interactive-callback": () => setNeedsTap(false),
          });
        } catch {
          reportFailure(
            "Não foi possível iniciar a verificação de segurança. Tente novamente.",
          );
        }
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Falha ao carregar a verificação de segurança.";
        reportFailure(message);
      });

    return () => {
      cancelled = true;
      setNeedsTap(false);
      safeRemoveWidget(widgetIdRef.current);
      widgetIdRef.current = null;
    };
  }, [action, resolvedTheme, retryCount]);

  useEffect(() => {
    if (!TURNSTILE_ENABLED || resetKey === 0) return;
    safeResetWidget(widgetIdRef.current);
  }, [resetKey]);

  const handleRetry = () => {
    setErrorMessage(null);
    onTokenRef.current("");
    safeRemoveWidget(widgetIdRef.current);
    widgetIdRef.current = null;
    setRetryCount((count) => count + 1);
  };

  if (!TURNSTILE_ENABLED) return null;

  return (
    <div className="mt-3">
      <div ref={containerRef} />
      {waiting && !errorMessage && (
        <p role="status" className="mt-2 text-xs text-foreground/80">
          {needsTap ? "Marque a caixa acima para continuar." : "Verificando segurança…"}
        </p>
      )}
      {errorMessage && (
        <div
          role="alert"
          className="mt-2 rounded-xl border border-amber-700/30 bg-amber-500/12 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-300/30 dark:bg-amber-400/12 dark:text-amber-200"
        >
          <p className="font-medium leading-relaxed">{errorMessage}</p>
          <button
            type="button"
            onClick={handleRetry}
            className="glass-interactive mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-current px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Tentar verificação novamente</span>
          </button>
        </div>
      )}
    </div>
  );
}
