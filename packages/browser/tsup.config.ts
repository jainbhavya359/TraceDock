/**
 * Build config for @tracedock-dev/browser.
 *
 * Why minify and include an IIFE bundle:
 * Browser telemetry ships to every end user's device. A strict `<5KB` gzipped
 * budget keeps host apps fast, and the IIFE bundle supports plain `<script>`
 * drop-in usage in non-bundler sites.
 */
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs", "iife"],
  globalName: "TraceDock",
  dts: true,
  minify: true,
  sourcemap: true,
  clean: true,
  target: "es2020"
});
