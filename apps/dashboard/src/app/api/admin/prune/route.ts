import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { extractApiKey } from "@/lib/auth";
import { getRuntime } from "@/lib/runtime";
import { MS_PER_DAY } from "@/lib/storage/stats";

export const dynamic = "force-dynamic";

function matchesSecret(candidate: string | null, expected: string | null): boolean {
  if (!candidate || !expected) return false;
  const a = createHash("sha256").update(candidate, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * POST /api/admin/prune
 * Deletes telemetry older than `TRACEDOCK_RETENTION_DAYS` and removes expired
 * user sessions. Call daily from a cron job (Railway, GitHub Actions, etc.)
 * using `Authorization: Bearer <TRACEDOCK_CRON_SECRET>`.
 */
export async function POST(req: Request) {
  const { config, store } = getRuntime();
  const secret = config.cronSecret ?? config.readKey;

  if (!secret) {
    return NextResponse.json(
      { error: "Configure TRACEDOCK_CRON_SECRET before calling /api/admin/prune." },
      { status: 503 }
    );
  }

  const candidate = extractApiKey(req.headers);
  if (!matchesSecret(candidate, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const cutoffMs = Date.now() - config.retentionDays * MS_PER_DAY;
  const telemetry = await store.pruneOlderThan(cutoffMs);
  const deletedSessions = await store.pruneExpiredSessions();

  return NextResponse.json({
    ok: true,
    retentionDays: config.retentionDays,
    cutoffIso: new Date(cutoffMs).toISOString(),
    telemetry,
    deletedSessions
  });
}
