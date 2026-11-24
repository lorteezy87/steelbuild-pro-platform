import { defineConfig } from "vitest/config";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  // the app compiles JSX with React's automatic runtime (@vitejs/plugin-react); tests that call components match it
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    // Bound simultaneous schema migrations and memory use on developer/CI hosts.
    // Individual concurrency regressions still launch their own racing operations.
    maxWorkers: 4,
    minWorkers: 1,
    include: [
      "server/**/*.test.ts",
      "server/**/*.spec.ts",
      "client/src/**/*.test.ts",
      "shared/**/*.test.ts",
    ],
  },
});
