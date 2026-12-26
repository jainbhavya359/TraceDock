/**
 * @tracedock-dev/dashboard — Hot-reload-safe runtime singleton.
 *
 * Automatically chooses persistence backend:
 * - `DATABASE_URL` set (Vercel / Neon / Supabase / RDS / Railway) -> `PostgresTelemetryStore`
 * - Otherwise (local zero-setup dev) -> `SqliteTelemetryStore`
 */
import { TokenBucketRateLimiter } from "./auth";
import { loadConfig, type DashboardConfig } from "./config";
import { PostgresTelemetryStore } from "./storage/postgres";
import { SqliteTelemetryStore } from "./storage/sqlite";
import type { TelemetryStore } from "./storage/types";
import type { ServiceDeps } from "./service";

interface RuntimeState extends ServiceDeps {
  config: DashboardConfig;
  store: TelemetryStore;
  rateLimiter: TokenBucketRateLimiter;
  loginRateLimiter: TokenBucketRateLimiter;
  signupRateLimiter: TokenBucketRateLimiter;
}

declare global {
  var __tracedockRuntime: RuntimeState | undefined;
}

export function getRuntime(): RuntimeState {
  if (!globalThis.__tracedockRuntime) {
    const config = loadConfig();
    const databaseUrl = process.env.DATABASE_URL?.trim();
    const store: TelemetryStore = databaseUrl
      ? new PostgresTelemetryStore(databaseUrl)
      : new SqliteTelemetryStore(config.dbPath);
    const rateLimiter = new TokenBucketRateLimiter(config.rateLimitPerMin);
    const loginRateLimiter = new TokenBucketRateLimiter(10);
    const signupRateLimiter = new TokenBucketRateLimiter(5);
    globalThis.__tracedockRuntime = {
      config,
      store,
      rateLimiter,
      loginRateLimiter,
      signupRateLimiter
    };
  }
  return globalThis.__tracedockRuntime;
}
