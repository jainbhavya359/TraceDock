/**
 * TraceDock root Vitest configuration.
 *
 * Why resolve workspace packages directly to `src/index.ts` in tests:
 * It lets cross-package tests run immediately with zero pre-build step while
 * keeping real package specifiers (`@tracedock/core`, etc.) in imports.
 * Production builds and consumers still resolve via each package's `exports`.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@tracedock/core": path.resolve(__dirname, "packages/core/src/index.ts"),
      "@tracedock/node": path.resolve(__dirname, "packages/node/src/index.ts"),
      "@tracedock/nextjs": path.resolve(__dirname, "packages/nextjs/src/index.ts"),
      "@tracedock/browser": path.resolve(__dirname, "packages/browser/src/index.ts")
    }
  },
  test: {
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "scripts/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**"],
    restoreMocks: true,
    clearMocks: true
  }
});
