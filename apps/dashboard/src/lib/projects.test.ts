import { afterEach, describe, expect, it } from "vitest";
import { TRACEDOCK_PROTOCOL_VERSION, type IngestBatch } from "@tracedock-dev/core";
import type { DashboardConfig } from "./config";
import {
  generateProjectKey,
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword
} from "./password";
import { handleIngest } from "./service";
import { SqliteTelemetryStore } from "./storage/sqlite";

const BASE_CONFIG: DashboardConfig = {
  dbPath: ":memory:",
  retentionDays: 30,
  publicIngestKey: null,
  serverIngestKey: null,
  readKey: null,
  cronSecret: null,
  allowedOrigins: ["http://localhost:3000"],
  maxBatchBytes: 64 * 1024,
  maxBatchEvents: 100,
  rateLimitPerMin: 200
};

describe("accounts, projects, isolation, and connection status", () => {
  let store: SqliteTelemetryStore;

  afterEach(() => {
    store?.close();
  });

  it("hashes passwords with scrypt and validates sessions cleanly", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const pwHash = hashPassword("super-secret-123");
    expect(verifyPassword("super-secret-123", pwHash)).toBe(true);
    expect(verifyPassword("wrong-password", pwHash)).toBe(false);

    const user = await store.createUser({
      email: "Owner@Example.com",
      name: "Alice",
      passwordHash: pwHash
    });
    expect(user.email).toBe("owner@example.com");

    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    await store.createAuthSession({
      tokenHash,
      userId: user.id,
      expiresAtMs: Date.now() + 60_000
    });
    expect((await store.findUserBySessionTokenHash(tokenHash))?.id).toBe(user.id);
    expect(await store.findUserBySessionTokenHash(tokenHash, Date.now() + 120_000)).toBeNull();

    // Expired session pruning deletes stale tokens cleanly.
    const expiredHash = hashToken(generateSessionToken());
    await store.createAuthSession({
      tokenHash: expiredHash,
      userId: user.id,
      expiresAtMs: Date.now() - 10_000
    });
    expect(await store.pruneExpiredSessions()).toBe(1);
  });

  it("isolates routes, errors, traces, and connection status strictly per project key", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const deps = { store, config: BASE_CONFIG };

    const alice = await store.createUser({
      email: "alice@example.com",
      name: "Alice",
      passwordHash: hashPassword("password123")
    });
    const bob = await store.createUser({
      email: "bob@example.com",
      name: "Bob",
      passwordHash: hashPassword("password123")
    });

    const keyA = generateProjectKey();
    const keyB = generateProjectKey();

    const projA = await store.createProject({
      ownerId: alice.id,
      name: "Alpha App",
      slug: "alpha-app",
      keyHash: keyA.hash,
      keyPrefix: keyA.prefix,
      allowedOrigins: ["http://localhost:3000"]
    });
    const projB = await store.createProject({
      ownerId: bob.id,
      name: "Beta App",
      slug: "beta-app",
      keyHash: keyB.hash,
      keyPrefix: keyB.prefix,
      allowedOrigins: ["http://localhost:4000"]
    });

    // Ownership checks
    expect((await store.findProjectByIdForOwner(projA.id, alice.id))?.id).toBe(projA.id);
    expect(await store.findProjectByIdForOwner(projA.id, bob.id)).toBeNull();

    // Initially waiting
    expect((await store.getProjectConnectionStatus(projA.id)).state).toBe("waiting");

    const now = Date.now();
    // Server heartbeat + span + error on Alpha App
    const batchA: IngestBatch = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      sent_at: now,
      sdk: "@tracedock-dev/nextjs@0.1.0",
      events: [
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          type: "custom",
          name: "tracedock.connected",
          ts: now,
          service: "alpha-api",
          attributes: { runtime: "node" }
        },
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          type: "span",
          ts: now,
          service: "alpha-api",
          trace_id: "11111111111111111111111111111111",
          span_id: "1111111111111111",
          name: "GET /api/alpha",
          kind: "http",
          start_ms: now,
          duration_ms: 120,
          status: "ok",
          http_method: "GET",
          route: "/api/alpha",
          http_status: 200
        },
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: "cccccccccccccccccccccccccccccccc",
          type: "error",
          ts: now,
          service: "alpha-api",
          error_name: "TypeError",
          message: "Shared error message",
          fingerprint: "deadbeef12345678",
          source: "server",
          route: "/api/alpha-secret",
          trace_id: "11111111111111111111111111111111",
          handled: false
        }
      ]
    };

    const resA = await handleIngest(
      new Request("http://localhost:3001/api/v1/ingest", {
        method: "POST",
        headers: { "x-tracedock-key": keyA.plaintext },
        body: JSON.stringify(batchA)
      }),
      deps
    );
    expect(resA.status).toBe(202);

    // Browser event on Beta App (from allowed origin)
    const batchB: IngestBatch = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      sent_at: now,
      sdk: "@tracedock-dev/browser@0.1.0",
      events: [
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: "dddddddddddddddddddddddddddddddd",
          type: "page",
          action: "view",
          path: "/beta-home",
          ts: now,
          service: "beta-web"
        },
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
          type: "error",
          ts: now,
          service: "beta-web",
          error_name: "TypeError",
          message: "Shared error message",
          fingerprint: "deadbeef12345678",
          source: "browser",
          route: "/beta-only",
          handled: false
        }
      ]
    };

    // Disallowed origin rejected for Beta App AND recorded on connection status
    const badOrigin = await handleIngest(
      new Request("http://localhost:3001/api/v1/ingest", {
        method: "POST",
        headers: {
          "x-tracedock-key": keyB.plaintext,
          origin: "http://evil.example.com"
        },
        body: JSON.stringify(batchB)
      }),
      deps
    );
    expect(badOrigin.status).toBe(403);
    const rejectedStatus = await store.getProjectConnectionStatus(projB.id, now + 100);
    expect(rejectedStatus.lastError?.status).toBe(403);
    expect(rejectedStatus.lastError?.message).toContain("http://evil.example.com");

    const resB = await handleIngest(
      new Request("http://localhost:3001/api/v1/ingest", {
        method: "POST",
        headers: {
          "x-tracedock-key": keyB.plaintext,
          origin: "http://localhost:4000"
        },
        body: JSON.stringify(batchB)
      }),
      deps
    );
    expect(resB.status).toBe(202);

    // Status checks
    const statusA = await store.getProjectConnectionStatus(projA.id, now + 5_000);
    expect(statusA.state).toBe("connected");
    expect(statusA.serverConnected).toBe(true);
    expect(statusA.browserConnected).toBe(false);

    const statusB = await store.getProjectConnectionStatus(projB.id, now + 5_000);
    expect(statusB.state).toBe("connected");
    expect(statusB.serverConnected).toBe(false);
    expect(statusB.browserConnected).toBe(true);

    // Strict route isolation
    const range = { fromMs: now - 60_000, toMs: now + 60_000 };
    expect((await store.getRouteMetrics({ ...range, projectId: projA.id })).map((r) => r.route)).toEqual([
      "/api/alpha"
    ]);
    expect(await store.getRouteMetrics({ ...range, projectId: projB.id })).toEqual([]);

    // Strict trace isolation
    expect(await store.getTrace("11111111111111111111111111111111", projA.id)).not.toBeNull();
    expect(await store.getTrace("11111111111111111111111111111111", projB.id)).toBeNull();

    // Same fingerprint error NEVER leaks sampleRoute or traceId across projects!
    const errA = await store.getErrorGroups({ ...range, projectId: projA.id });
    const errB = await store.getErrorGroups({ ...range, projectId: projB.id });
    expect(errA[0]?.sampleRoute).toBe("/api/alpha-secret");
    expect(errB[0]?.sampleRoute).toBe("/beta-only");
    expect(errB[0]?.sampleTraceId).toBeNull();
  });

  it("imports legacy unowned events into an owned project", async () => {
    store = new SqliteTelemetryStore(":memory:");
    const now = Date.now();
    await store.insertEvents([
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "ffffffffffffffffffffffffffffffff",
        type: "page",
        action: "view",
        path: "/legacy",
        ts: now,
        service: "old-web"
      }
    ]);
    expect(await store.getLegacyEventCount()).toBe(1);

    const user = await store.createUser({
      email: "imp@example.com",
      name: "Imp",
      passwordHash: hashPassword("password123")
    });
    const key = generateProjectKey();
    const project = await store.createProject({
      ownerId: user.id,
      name: "Imported",
      slug: "imported",
      keyHash: key.hash,
      keyPrefix: key.prefix,
      allowedOrigins: ["http://localhost:3000"]
    });

    expect(await store.assignLegacyEventsToProject(project.id)).toBe(1);
    expect(await store.getLegacyEventCount()).toBe(0);
    expect((await store.getProjectConnectionStatus(project.id, now + 1000)).browserConnected).toBe(true);
  });

  it("populates a self-contained sample project with API, DB, errors, and Web Vitals", async () => {
    const { buildSampleProjectEvents } = await import("./sample-data");
    store = new SqliteTelemetryStore(":memory:");
    const user = await store.createUser({
      email: "sample@example.com",
      name: "Sample",
      passwordHash: hashPassword("password123")
    });
    const key = generateProjectKey();
    const project = await store.createProject({
      ownerId: user.id,
      name: "Sample Storefront",
      slug: "sample-storefront",
      keyHash: key.hash,
      keyPrefix: key.prefix,
      allowedOrigins: ["http://localhost:3000"]
    });

    const now = Date.now();
    const sampleEvents = buildSampleProjectEvents(now);
    expect(sampleEvents.length).toBeGreaterThan(50);
    const inserted = await store.insertEvents(sampleEvents, project.id);
    expect(inserted).toBe(sampleEvents.length);

    const status = await store.getProjectConnectionStatus(project.id, now + 1000);
    expect(status.serverConnected).toBe(true);
    expect(status.browserConnected).toBe(true);

    const range = { fromMs: now - 14 * 86_400_000, toMs: now + 60_000, projectId: project.id };
    expect((await store.getRouteMetrics(range)).length).toBeGreaterThanOrEqual(2);
    expect((await store.getPageMetrics(range)).length).toBeGreaterThanOrEqual(1);
    expect((await store.getErrorGroups(range)).length).toBeGreaterThanOrEqual(1);
  });
});
