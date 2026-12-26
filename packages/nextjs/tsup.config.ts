/**
 * Build config for @tracedock-dev/nextjs.
 *
 * Why keep `next`, `mongoose`, and sibling TraceDock packages external:
 * Peer/sibling deps must resolve to the host app's single installed instance
 * (especially Mongoose, where dual instances break model/plugin registration).
 */
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node22",
  external: ["@tracedock-dev/core", "@tracedock-dev/node", "next", "next/server", "mongoose"]
});
