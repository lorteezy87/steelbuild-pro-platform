import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "local-data/**",
      "drizzle/meta/**",
      "drizzle/migrations/**",
      "client/public/**",
      "patches/**",
      // the Ferro landing is its own Vite app with its own type-check (site/README.md)
      "site/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["client/src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: [
      "server/**/*.ts",
      "shared/**/*.ts",
      "scripts/**/*.{ts,mjs}",
      "drizzle/**/*.ts",
      "*.{ts,js,mjs}",
    ],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      // TypeScript already reports undefined names; the core rule misfires on type-only globals.
      "no-undef": "off",
      // Baseline, tracked as warnings until the remaining uses are typed.
      "@typescript-eslint/no-explicit-any": "warn",
      // Deliberate: these patterns reject control characters in file names and storage keys.
      "no-control-regex": "off",
      // Redundant escapes inside the unit, weight and export parsers are harmless; do not churn tested regexes.
      "no-useless-escape": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-constant-condition": ["error", { checkLoops: false }],
      "@typescript-eslint/no-unused-expressions": [
        "error",
        { allowShortCircuit: true, allowTernary: true },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrors: "none",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    files: ["**/*.test.{ts,tsx,mjs}", "scripts/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
      "@typescript-eslint/no-this-alias": "off",
    },
  }
);
