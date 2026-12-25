/**
 * @tracedock/dashboard — Hot-reload-safe runtime singleton.
 *
 * Why attach to `globalThis`:
 * Next.js dev mode reloads route modules on edits. Keeping the SQLite
 * connection and in-memory rate limiter on `globalThis` prevents leaking open
 * file handles and keeps rate-limit buckets consistent across handlers.
 */
import { TokenBucketRateLimiter } from "./auth";
import { loadConfig, type DashboardConfig } from "./config";
import { SqliteTelemetryStore } from "./storage/sqlite";
import type { ServiceDeps } from "./service";

interface RuntimeState extends ServiceDeps {
  config: DashboardConfig;
  store: SqliteTelemetryStore;
  rateLimiter: TokenBucketRateLimiter;
}

declare global {
  var __tracedockRuntime: RuntimeState | undefined;
}

export function getRuntime(): RuntimeState {
  if (!globalThis.__tracedockRuntime) {
    const config = loadConfig();
    const store = new SqliteTelemetryStore(config.dbPath);
    const rateLimiter = new TokenBucketRateLimiter(config.rateLimitPerMin);
    globalThis.__tracedockRuntime = { config, store, rateLimiter };
  }
  return globalThis.__tracedockRuntime;
}
