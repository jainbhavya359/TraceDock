/**
 * @tracedock-dev/dashboard — SSRF-safe webhook alert validator & evaluator.
 *
 * Supports Slack, Discord, and generic JSON webhooks with a 15-minute cooldown
 * per project so sustained outages never flood notification channels.
 */
import type { ProjectRecord, TelemetryStore } from "./storage/types";

export const ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const ALERT_WINDOW_MS = 15 * 60 * 1000;
const MIN_REQUESTS_FOR_ALERT = 5;

const BLOCKED_HOSTS = new Set(["169.254.169.254", "metadata.google.internal"]);

export function validateWebhookUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Webhook URL is required." };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid URL starting with https://" };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host)) {
    return { ok: false, error: "That host is not allowed for webhooks." };
  }

  const isLocalDev = host === "localhost" || host === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(isLocalDev && parsed.protocol === "http:")) {
    return {
      ok: false,
      error: "Webhook URLs must use https:// (http:// is allowed only for localhost)."
    };
  }

  return { ok: true, url: parsed.toString() };
}

export interface AlertEvaluation {
  shouldAlert: boolean;
  reasons: string[];
  errorRate: number;
  p95LatencyMs: number;
  totalRequests: number;
}

export async function evaluateProjectAlerts(
  project: ProjectRecord,
  store: TelemetryStore,
  nowMs = Date.now()
): Promise<AlertEvaluation> {
  const empty: AlertEvaluation = {
    shouldAlert: false,
    reasons: [],
    errorRate: 0,
    p95LatencyMs: 0,
    totalRequests: 0
  };

  if (!project.alertEnabled || !project.alertWebhookUrl) return empty;
  if (project.lastAlertAtMs !== null && nowMs - project.lastAlertAtMs < ALERT_COOLDOWN_MS) {
    return empty;
  }

  const overview = await store.getOverview({
    fromMs: nowMs - ALERT_WINDOW_MS,
    toMs: nowMs,
    projectId: project.id
  });

  if (overview.totalRequests < MIN_REQUESTS_FOR_ALERT) {
    return {
      ...empty,
      errorRate: overview.errorRate,
      p95LatencyMs: overview.p95LatencyMs,
      totalRequests: overview.totalRequests
    };
  }

  const reasons: string[] = [];
  if (overview.errorRate >= project.alertErrorRateThreshold) {
    reasons.push(
      `Error rate ${overview.errorRate.toFixed(1)}% (threshold ${project.alertErrorRateThreshold}%)`
    );
  }
  if (overview.p95LatencyMs >= project.alertP95ThresholdMs) {
    reasons.push(
      `p95 latency ${Math.round(overview.p95LatencyMs)}ms (threshold ${Math.round(project.alertP95ThresholdMs)}ms)`
    );
  }

  return {
    shouldAlert: reasons.length > 0,
    reasons,
    errorRate: overview.errorRate,
    p95LatencyMs: overview.p95LatencyMs,
    totalRequests: overview.totalRequests
  };
}

export async function dispatchWebhookAlert(
  webhookUrl: string,
  payload: {
    project: string;
    reasons: string[];
    errorRate: number;
    p95LatencyMs: number;
    totalRequests: number;
    isTest?: boolean;
  }
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const validated = validateWebhookUrl(webhookUrl);
  if (!validated.ok) return { ok: false, error: validated.error };

  const prefix = payload.isTest ? "[TraceDock Test]" : "[TraceDock Alert]";
  const message = `${prefix} ${payload.project}: ${payload.reasons.join(" · ")} (${payload.totalRequests} req in last 15m)`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(validated.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        // Compatible with Slack (`text`), Discord (`content`), and generic JSON consumers.
        text: message,
        content: message,
        project: payload.project,
        reasons: payload.reasons,
        errorRate: payload.errorRate,
        p95LatencyMs: payload.p95LatencyMs,
        totalRequests: payload.totalRequests,
        test: Boolean(payload.isTest),
        timestamp: new Date().toISOString()
      })
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Webhook delivery failed" };
  } finally {
    clearTimeout(timer);
  }
}
