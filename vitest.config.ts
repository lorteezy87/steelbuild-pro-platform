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
    // Set-up hooks in the MySQL tests create a database and run every migration. Measuring coverage
    // slows that enough to pass a 30-second limit on a busy CI machine.
    hookTimeout: 120_000,
    include: [
      "server/**/*.test.ts",
      "server/**/*.spec.ts",
      "client/src/**/*.test.ts",
      // Component tests render in a browser-like page; each names it with "@vitest-environment jsdom".
      "client/src/**/*.test.tsx",
      "shared/**/*.test.ts",
    ],
    coverage: {
      provider: "v8",
      // The numbers a reader sees are for the app's own code, not tests, scripts or generated files.
      include: ["server/**/*.ts", "shared/**/*.ts", "client/src/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.ts",
        "**/*.test.tsx",
        "**/*.spec.ts",
        "client/src/components/ui/**",
        "**/*.d.ts",
      ],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
    },
  },
});
