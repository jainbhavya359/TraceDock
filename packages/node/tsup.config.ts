/**
 * Build config for @tracedock/node.
 *
 * Why keep `@tracedock/core` external:
 * Avoids duplicating core code inside consumers' bundles when they install
 * multiple TraceDock packages together.
 */
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node22",
  external: ["@tracedock/core"]
});
