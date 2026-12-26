/**
 * Build config for @tracedock-dev/core.
 *
 * Why dual ESM + CJS output:
 * Modern apps (Next.js App Router, Vite) consume ESM, while legacy Node/Express
 * apps often still use `require()`. Emitting both avoids consumer friction.
 */
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022"
});
