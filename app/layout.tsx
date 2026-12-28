import type { Metadata, Viewport } from "next";
import { Barlow } from "next/font/google";
import QueryProvider from "./components/QueryProvider";
import { ThemeProvider } from "./components/ThemeProvider";
import "./globals.css";

const barlow = Barlow({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-barlow",
});

const themeScript = `
(function() {
  try {
    var stored = localStorage.getItem('transporte-df-theme');
    var resolved = (stored === 'light' || stored === 'dark')
      ? stored
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.classList.add(resolved);
  } catch (e) {}
})();
`;

// During a deploy a file can be missing for a moment, before any code of the app runs. error.tsx covers the rest,
// with the same key against a loop. Without internet a reload only loses what is on the screen.
const missingFileScript = `
addEventListener('error', function(event) {
  if (!navigator.onLine || String(event.target.src || event.target.href).indexOf('/_next/static/') < 0) return;
  try {
    if (Date.now() - Number(sessionStorage.getItem('antiwalk-chunk-reload')) < 60000) return;
    sessionStorage.setItem('antiwalk-chunk-reload', String(Date.now()));
    location.reload();
  } catch (e) {}
}, true);
`;

// Every screen of the shell is the same page, and useUrlSync goes back between them by itself. The router would ask
// the server for the page again, or reload it when offline, so this listener has to come before its own.
const backScript = `
addEventListener('popstate', function(event) {
  var entry = event.state && event.state.antiwalk;
  if (entry && !dispatchEvent(new CustomEvent('antiwalk-back', { detail: entry, cancelable: true }))) {
    event.stopImmediatePropagation();
  }
});
`;

const swScript = `
(function() {
  if (!('serviceWorker' in navigator)) return;
  var setup = function() {
    if (${process.env.NODE_ENV !== "production"}) {
      navigator.serviceWorker.getRegistrations().then(function(registrations) {
        registrations.forEach(function(registration) {
          var worker = registration.active || registration.waiting || registration.installing;
          if (!worker || worker.scriptURL === location.origin + '/sw.js') {
            registration.unregister().catch(function() {});
          }
        });
      }).catch(function() {});
      return;
    }
    // On the first visit files load before the worker takes over: ask again once the page settles, so it saves them.
    navigator.serviceWorker.addEventListener('controllerchange', function() {
      setTimeout(function() {
        performance.getEntriesByType('resource').forEach(function(entry) {
          if (entry.name.indexOf(location.origin + '/_next/static/') === 0) fetch(entry.name).catch(function() {});
        });
      }, 5000);
    });
    navigator.serviceWorker.register('/sw.js').catch(function() {});
  };
  if (document.readyState !== 'loading') {
    setup();
  } else {
    document.addEventListener('DOMContentLoaded', setup, { once: true });
  }
})();
`;

export const metadata: Metadata = {
  // Link previews need the full address of the image.
  metadataBase: new URL("https://app.antiwalk.workers.dev"),
  title: {
    default: "Antiwalk - Ônibus e metrô do DF em tempo real",
    template: "%s | Antiwalk",
  },
  description:
    "Aplicativo de transporte público do Distrito Federal. Encontre linhas de ônibus, estações de metrô e planeje suas rotas com facilidade.",
  applicationName: "Antiwalk",
  keywords: [
    "transporte",
    "ônibus",
    "metrô",
    "Brasília",
    "DF",
    "rotas",
    "linhas",
  ],
  authors: [{ name: "Antiwalk" }],
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Antiwalk",
  },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    title: "Antiwalk - Ônibus e metrô do DF em tempo real",
    description:
      "Encontre linhas de ônibus, estações de metrô e planeje suas rotas no Distrito Federal com facilidade.",
    locale: "pt_BR",
    type: "website",
    siteName: "Antiwalk",
    images: [{ url: "/og.jpg", width: 1200, height: 630, alt: "Telas do Antiwalk com os ônibus de uma linha no mapa e os próximos ônibus de uma parada" }],
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#E9E4D8" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={barlow.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: missingFileScript }} />
        <script dangerouslySetInnerHTML={{ __html: backScript }} />
        <script dangerouslySetInnerHTML={{ __html: swScript }} />
      </head>
      <body className={`${barlow.className} antialiased overscroll-none bg-background text-foreground`}>
        <ThemeProvider>
          <QueryProvider>{children}</QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
