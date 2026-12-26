/**
 * @tracedock-dev/dashboard — Runtime configuration loader.
 *
 * Reads split API keys, storage path, and ingestion guardrails from environment
 * variables with safe local-development defaults.
 */
import path from "node:path";

export interface DashboardConfig {
  dbPath: string;
  retentionDays: number;
  publicIngestKey: string | null;
  serverIngestKey: string | null;
  readKey: string | null;
  cronSecret: string | null;
  allowedOrigins: string[];
  maxBatchBytes: number;
  maxBatchEvents: number;
  rateLimitPerMin: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): DashboardConfig {
  const allowedOrigins = (env.TRACEDOCK_ALLOWED_ORIGINS ?? "http://localhost:3000,http://localhost:3001")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    dbPath: env.TRACEDOCK_DB_PATH
      ? path.resolve(env.TRACEDOCK_DB_PATH)
      : path.resolve(process.cwd(), "data", "tracedock.db"),
    retentionDays: parsePositiveInt(env.TRACEDOCK_RETENTION_DAYS, 30),
    publicIngestKey: env.TRACEDOCK_PUBLIC_INGEST_KEY?.trim() || null,
    serverIngestKey: env.TRACEDOCK_SERVER_INGEST_KEY?.trim() || null,
    readKey: env.TRACEDOCK_READ_KEY?.trim() || null,
    cronSecret: env.TRACEDOCK_CRON_SECRET?.trim() || null,
    allowedOrigins,
    maxBatchBytes: parsePositiveInt(env.TRACEDOCK_MAX_BATCH_BYTES, 262_144),
    maxBatchEvents: parsePositiveInt(env.TRACEDOCK_MAX_BATCH_EVENTS, 200),
    rateLimitPerMin: parsePositiveInt(env.TRACEDOCK_RATE_LIMIT_PER_MIN, 120)
  };
}
