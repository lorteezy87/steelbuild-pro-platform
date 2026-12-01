import "dotenv/config";
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { publicPlatformScript } from "./server/_core/publicConfig";
import { offlineFieldPlugin } from "./scripts/offlinePlugin";

// Static development and static publishing use the same public-value whitelist
// as Express. Runtime-only secrets never enter the browser bundle. Express keeps
// serving this path dynamically when the application server is selected.
function vitePluginPublicPlatformConfig(): Plugin {
  return {
    name: "manus-public-platform-config",
    configureServer(server) {
      server.middlewares.use("/api/platform/config.js", (_req, res) => {
        res.setHeader("Content-Type", "application/javascript");
        res.setHeader("Cache-Control", "no-store");
        res.end(publicPlatformScript());
      });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "api/platform/config.js",
        source: publicPlatformScript(),
      });
    },
  };
}

// The Windows local edition (LOCAL_MODE=true) runs without Manus Preview tooling.
const localMode = process.env.LOCAL_MODE === "true";

/**
 * Browser source maps for Sentry. Only when all three settings are present at build time (Railway passes
 * them to the Docker build): maps are made, uploaded with debug IDs that tie each built file to its map,
 * and deleted before the files are served, so nobody else can download the original source.
 * Without them the build is as before: no maps at all.
 */
const sentryUpload = (() => {
  const authToken = process.env.SENTRY_AUTH_TOKEN?.trim();
  const org = process.env.SENTRY_ORG?.trim();
  const project = process.env.SENTRY_PROJECT?.trim();
  if (!authToken || !org || !project) return null;
  return sentryVitePlugin({
    authToken,
    org,
    project,
    telemetry: false,
    // The release is set when the server starts (RAILWAY_DEPLOYMENT_ID); debug IDs need no release.
    release: { create: false, finalize: false, inject: false },
    sourcemaps: {
      filesToDeleteAfterUpload: [
        path.resolve(import.meta.dirname, "dist/public/**/*.map"),
      ],
    },
  });
})();

const plugins = [
  offlineFieldPlugin(),
  vitePluginPublicPlatformConfig(),
  react(),
  tailwindcss(),
  ...(localMode ? [] : [jsxLocPlugin()]),
  ...(sentryUpload ? [sentryUpload] : []),
];

export default defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    // "hidden": maps are made for the upload, but the built files do not point to them.
    sourcemap: sentryUpload ? "hidden" : false,
    rollupOptions: {
      output: {
        // Libraries change far less often than the app. In their own files, a browser that already has them
        // downloads only the app's own code after a deploy, and the files load side by side on first visit.
        manualChunks(id) {
          const match = id.match(
            /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/
          );
          if (!match) return undefined;
          const name = match[1];
          if (name === "react" || name === "react-dom" || name === "scheduler")
            return "vendor-react";
          if (name === "zod") return "vendor-zod";
          if (
            name.startsWith("@tanstack/") ||
            name.startsWith("@trpc/") ||
            name === "superjson" ||
            name === "copy-anything" ||
            name === "is-what"
          )
            return "vendor-data";
          if (
            name.startsWith("@radix-ui/") ||
            name.startsWith("@floating-ui/") ||
            name === "react-remove-scroll" ||
            name === "react-remove-scroll-bar" ||
            name === "react-style-singleton" ||
            name === "use-sidecar" ||
            name === "use-callback-ref" ||
            name === "aria-hidden" ||
            name === "cmdk" ||
            name === "sonner" ||
            name === "tailwind-merge" ||
            name === "clsx" ||
            name === "class-variance-authority"
          )
            return "vendor-ui";
          return undefined;
        },
      },
    },
  },
  server: {
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1",
    ],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
