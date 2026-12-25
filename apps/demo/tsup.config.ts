import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["apps/demo/src/server.ts"],
  format: ["esm"],
  outDir: "apps/demo/dist",
  target: "node22",
  platform: "node",
  external: ["node:sqlite", "node:http", "node:async_hooks"],
  removeNodeProtocol: false,
  clean: true
});
