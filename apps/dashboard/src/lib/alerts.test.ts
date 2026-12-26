import { afterEach, describe, expect, it } from "vitest";
import { TRACEDOCK_PROTOCOL_VERSION, type SpanEvent } from "@tracedock-dev/core";
import { ALERT_COOLDOWN_MS, evaluateProjectAlerts, validateWebhookUrl } from "./alerts";
import { generateProjectKey, hashPassword } from "./password";
import { SqliteTelemetryStore } from "./storage/sqlite";

describe("webhook alerts & SSRF validation", () => {
  let store: SqliteTelemetryStore;

  afterEach(() => {
    store?.close();
  });

  it("allows HTTPS and localhost webhooks while rejecting metadata IPs and plain HTTP", () => {
    expect(validateWebhookUrl("https://hooks.slack.com/services/T00/B00/XXX").ok).toBe(true);
    expect(validateWebhookUrl("http://localhost:4000/hook").ok).toBe(true);
    expect(validateWebhookUrl("http://example.com/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateWebhookUrl("not-a-url").ok).toBe(false);
  });

  it("triggers alerts when error/latency thresholds breach and enforces cooldown", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const user = await store.createUser({
      email: "alerts@example.com",
      name: "Alerts",
      passwordHash: hashPassword("password123")
    });
    const key = generateProjectKey();
    const project = await store.createProject({
      ownerId: user.id,
      name: "Alert App",
      slug: "alert-app",
      keyHash: key.hash,
      keyPrefix: key.prefix,
      allowedOrigins: ["http://localhost:3000"]
    });

    const configured = (await store.updateProject(project.id, user.id, {
      alertEnabled: true,
      alertWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      alertErrorRateThreshold: 10,
      alertP95ThresholdMs: 500
    }))!;

    const now = Date.now();
    // 6 requests: 2 errors (33% >= 10%) and slow p95 (900ms >= 500ms)
    const spans: SpanEvent[] = Array.from({ length: 6 }, (_, i) => ({
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: `${i}`.padStart(32, "a"),
      type: "span",
      ts: now - 30_000 + i * 1000,
      service: "api",
      trace_id: `${i}`.padStart(32, "b"),
      span_id: `${i}`.padStart(16, "c"),
      name: "GET /api/work",
      kind: "http",
      http_method: "GET",
      route: "/api/work",
      http_status: i < 2 ? 500 : 200,
      start_ms: now - 30_000 + i * 1000,
      duration_ms: i === 5 ? 900 : 120,
      status: i < 2 ? "error" : "ok"
    }));
    await store.insertEvents(spans, configured.id);

    const eval1 = await evaluateProjectAlerts(configured, store, now);
    expect(eval1.shouldAlert).toBe(true);
    expect(eval1.reasons.length).toBe(2);

    // Mark sent -> inside cooldown window must NOT re-alert
    await store.markProjectAlertSent(configured.id, now);
    const afterSent = (await store.findProjectById(configured.id))!;
    expect((await evaluateProjectAlerts(afterSent, store, now + 60_000)).shouldAlert).toBe(false);

    // After cooldown expires (still inside 15m window check edge)
    expect(afterSent.lastAlertAtMs).toBe(now);
    expect(ALERT_COOLDOWN_MS).toBe(15 * 60 * 1000);
  });
});
