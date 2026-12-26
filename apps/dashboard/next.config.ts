/**
 * Next.js configuration for @tracedock-dev/dashboard.
 *
 * Why `serverExternalPackages`:
 * `node:sqlite` is a Node 22 built-in module. Marking it external prevents
 * Turbopack/Webpack from trying to bundle it into server chunks.
 *
 * Why `turbopack.root`:
 * Pins workspace root to the TraceDock monorepo so an unrelated lockfile higher
 * up the directory tree never confuses module resolution.
 */
import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["node:sqlite", "pg"],
  transpilePackages: ["@tracedock-dev/core"],
  turbopack: {
    root: path.resolve(import.meta.dirname, "../..")
  }
};

export default nextConfig;
