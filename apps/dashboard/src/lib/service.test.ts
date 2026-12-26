import { afterEach, describe, expect, it } from "vitest";
import { REDACTED, TRACEDOCK_PROTOCOL_VERSION, type IngestBatch } from "@tracedock-dev/core";
import { TokenBucketRateLimiter } from "./auth";
import type { DashboardConfig } from "./config";
import { handleIngest, handleQuery } from "./service";
import { SqliteTelemetryStore } from "./storage/sqlite";

function makeConfig(overrides: Partial<DashboardConfig> = {}): DashboardConfig {
  return {
    dbPath: ":memory:",
    retentionDays: 30,
    publicIngestKey: "td_pub_test",
    serverIngestKey: "td_srv_test",
    readKey: "td_read_test",
    cronSecret: "td_cron_test",
    allowedOrigins: ["http://localhost:3000"],
    maxBatchBytes: 4096,
    maxBatchEvents: 50,
    rateLimitPerMin: 100,
    ...overrides
  };
}

function makeBatch(overrides: Partial<IngestBatch> = {}): IngestBatch {
  return {
    v: TRACEDOCK_PROTOCOL_VERSION,
    sent_at: Date.now(),
    sdk: "@tracedock-dev/node@0.1.0",
    events: [
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "0123456789abcdef0123456789abcdef",
        type: "error",
        ts: Date.now(),
        service: "shop",
        error_name: "Error",
        message: "Payment failed for alice@example.com",
        fingerprint: "9988776655443322",
        source: "server",
        handled: false
      }
    ],
    ...overrides
  };
}

describe("ingestion & query HTTP service", () => {
  let store: SqliteTelemetryStore;

  afterEach(() => {
    store?.close();
  });

  it("enforces split API keys and Origin allowlisting", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const deps = { store, config: makeConfig() };

    const missingKey = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        body: JSON.stringify(makeBatch())
      }),
      deps
    );
    expect(missingKey.status).toBe(401);

    // Read key must NEVER be accepted for ingestion.
    const readKeyOnIngest = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        headers: { "x-tracedock-key": "td_read_test" },
        body: JSON.stringify(makeBatch())
      }),
      deps
    );
    expect(readKeyOnIngest.status).toBe(401);

    // Public key from disallowed Origin -> 403.
    const badOrigin = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        headers: {
          "x-tracedock-key": "td_pub_test",
          origin: "https://evil.example.com"
        },
        body: JSON.stringify(makeBatch())
      }),
      deps
    );
    expect(badOrigin.status).toBe(403);

    // Public key must NEVER be accepted for dashboard reads.
    const pubKeyOnRead = await handleQuery(
      new Request("http://localhost/api/v1/query/overview", {
        headers: { "x-tracedock-key": "td_pub_test" }
      }),
      "overview",
      deps
    );
    expect(pubKeyOnRead.status).toBe(401);
  });

  it("rejects oversized payloads (413), invalid schemas (400), and rate limits (429)", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const limiter = new TokenBucketRateLimiter(1);
    const deps = {
      store,
      config: makeConfig({ maxBatchBytes: 512 }),
      rateLimiter: limiter
    };

    const oversized = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        headers: { "x-tracedock-key": "td_srv_test" },
        body: JSON.stringify({ pad: "x".repeat(600) })
      }),
      deps
    );
    expect(oversized.status).toBe(413);

    // Second request immediately triggers token bucket rate limit.
    const limited = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        headers: { "x-tracedock-key": "td_srv_test" },
        body: JSON.stringify(makeBatch())
      }),
      deps
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();

    const invalid = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        headers: { "x-tracedock-key": "td_srv_test" },
        body: JSON.stringify({ v: 1, sent_at: Date.now(), sdk: "x", events: [] })
      }),
      { store, config: makeConfig() }
    );
    expect(invalid.status).toBe(400);
  });

  it("accepts valid batches (202), applies defense-in-depth redaction, and serves queries", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const deps = { store, config: makeConfig() };

    const ingestRes = await handleIngest(
      new Request("http://localhost/api/v1/ingest", {
        method: "POST",
        headers: { "x-tracedock-key": "td_srv_test" },
        body: JSON.stringify(makeBatch())
      }),
      deps
    );
    expect(ingestRes.status).toBe(202);
    expect(await ingestRes.json()).toEqual({ ok: true, accepted: 1, received: 1 });

    const queryRes = await handleQuery(
      new Request("http://localhost/api/v1/query/errors", {
        headers: { "x-tracedock-key": "td_read_test" }
      }),
      "errors",
      deps
    );
    expect(queryRes.status).toBe(200);
    const body = (await queryRes.json()) as { groups: Array<{ message: string }> };
    expect(body.groups).toHaveLength(1);
    expect(body.groups[0]?.message).toBe(`Payment failed for ${REDACTED}`);
  });
});
