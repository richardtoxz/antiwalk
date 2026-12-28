"use client";

import "./globals.css";
import ErrorPage from "./error";

/** The same page for an error outside the layout, which has to bring its own document. */
export default function GlobalErrorPage({ error }: { error: Error }) {
  return (
    <html lang="pt-BR">
      <body>
        <ErrorPage error={error} />
      </body>
    </html>
  );
}
