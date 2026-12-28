"use client";

import { useEffect } from "react";

const RELOADED_AT_KEY = "antiwalk-chunk-reload";
// Chromium, Firefox and Safari each word a missing chunk differently.
const MISSING_CHUNK = /dynamically imported module|Importing a module script failed|preload CSS/i;

export default function ErrorPage({ error }: { error: Error }) {
  useEffect(() => {
    // A deploy removes the files of the version that is still open: load the new one, once.
    if (!MISSING_CHUNK.test(error.message)) return;
    try {
      if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT_KEY)) < 60_000) return;
      sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
      window.location.reload();
    } catch {
      // Without storage there is no loop guard: leave it to the button.
    }
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-bold">Algo deu errado</h1>
      <p className="text-sm text-muted-foreground">Recarregue para continuar. Seus favoritos estão salvos.</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-11 rounded-full bg-foreground px-5 font-semibold text-background"
      >
        Recarregar
      </button>
    </main>
  );
}
