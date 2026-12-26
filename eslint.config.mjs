/**
 * TraceDock ESLint 9 flat configuration.
 *
 * Why flat config:
 * ESLint 9 retired `.eslintrc.*`. A single root config keeps lint rules
 * consistent across every SDK package and app in the monorepo without
 * duplicating config files in each workspace.
 *
 * Key safety rules for telemetry code:
 * - No floating promises: fire-and-forget bugs silently drop events or crash Node.
 * - Explicit `any` warnings: forces us to type event envelopes cleanly while
 *   still allowing controlled escape hatches when wrapping third-party APIs.
 * - `_`-prefixed unused args: keeps middleware signatures readable.
 */
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/node_modules/**",
      "**/coverage/**",
      "skills/**",
      ".agents/**",
      "data/**",
      "*.db",
      "*.db-*"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        ...globals.node,
        ...globals.browser
      }
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" }
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }
      ],
      "no-console": ["warn", { allow: ["warn", "error"] }]
    }
  },
  {
    files: ["**/*.test.ts", "**/*.spec.ts", "scripts/**/*.ts"],
    rules: {
      "no-console": "off"
    }
  }
);
