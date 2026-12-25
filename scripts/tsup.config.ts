/**
 * Build config for TraceDock CLI scripts (`scripts/seed.ts`).
 *
 * Why `removeNodeProtocol: false`:
 * Node 22's built-in `node:sqlite` module is ONLY resolvable with the `node:`
 * prefix (bare `"sqlite"` throws `ERR_MODULE_NOT_FOUND`). Disabling `tsup`'s
 * legacy protocol stripper preserves `import { DatabaseSync } from "node:sqlite"`.
 */
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["scripts/seed.ts"],
  format: ["esm"],
  outDir: "scripts/dist",
  target: "node22",
  platform: "node",
  external: ["node:sqlite"],
  removeNodeProtocol: false,
  clean: true
});
