import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "3a7c359f12ed928e14672d0dee4df91b",
  worker: defineWorker({
    name: "app",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-11-24",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      // Files that skip the Worker do not count against the daily requests of the free plan.
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*", "!/icon*", "!/apple-icon.png", "!/manifest.json", "!/sw.js"],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
