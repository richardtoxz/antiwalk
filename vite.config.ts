import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import vinext from "vinext";
import { defineConfig, type Plugin } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

const ALLOWED_MAPLIBRE_WORKERS = new Set([
  "maplibre-gl-worker.mjs",
  "maplibre-gl-shared.mjs",
]);

/**
 * Serves MapLibre's worker modules untouched in development. Vite's dev transform adds its
 * reload client to any module it serves, and that client needs a `document`, which a worker
 * lacks. Production builds bundle the worker normally.
 */
function maplibreWorkerInDev(): Plugin {
  const dir = path.resolve("node_modules/maplibre-gl/dist");
  return {
    name: "maplibre-worker-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__maplibre", (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const rawPath = (req.url ?? "").split("?")[0];
        const basename = path.basename(rawPath);
        if (rawPath !== `/${basename}` || !ALLOWED_MAPLIBRE_WORKERS.has(basename)) {
          return next();
        }
        const file = path.join(dir, basename);
        try {
          const stat = statSync(file);
          if (!stat.isFile()) return next();
          res.setHeader("Content-Type", "text/javascript; charset=utf-8");
          res.setHeader("X-Content-Type-Options", "nosniff");
          if (req.method === "HEAD") {
            res.setHeader("Content-Length", String(stat.size));
            res.end();
            return;
          }
        } catch {
          return next();
        }
        const stream = createReadStream(file);
        stream.on("error", () => res.destroy());
        stream.pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [
    maplibreWorkerInDev(),
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
