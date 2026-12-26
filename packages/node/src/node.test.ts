import { EventEmitter } from "node:events";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { SpanEvent, TelemetryEvent } from "@tracedock-dev/core";
import {
  NodeTelemetryClient,
  createHttpMiddleware,
  getActiveTrace,
  getOutgoingTraceHeaders,
  installAutoHttpTracing,
  isAutoHttpTracingInstalled,
  normalizeRoutePath,
  resetAutoHttpTracing,
  resetNodeTelemetry,
  runWithTrace,
  setTraceUser,
  withSpan
} from "./index.js";

describe("@tracedock-dev/node", () => {
  it("isolates AsyncLocalStorage trace context across concurrent requests", async () => {
    const captured: TelemetryEvent[] = [];
    const client = new NodeTelemetryClient({
      service: "api",
      sender: async (events) => {
        captured.push(...events);
        return true;
      }
    });

    const runReq = async (traceId: string, userId: string, delayMs: number) =>
      runWithTrace({ traceId, spanId: "0000000000000001", sessionId: `sess_${userId}` }, async () => {
        await new Promise((r) => setTimeout(r, delayMs));
        setTraceUser(userId);
        await withSpan({ name: "db.find users", kind: "db", client }, async () => {
          await new Promise((r) => setTimeout(r, 5));
          expect(getActiveTrace()?.traceId).toBe(traceId);
          expect(getOutgoingTraceHeaders()["x-trace-id"]).toBe(traceId);
        });
      });

    await Promise.all([
      runReq("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "user_A", 20),
      runReq("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "user_B", 5)
    ]);

    await client.flush();
    expect(captured).toHaveLength(2);

    const spanA = captured.find((e) => e.user_id === "user_A") as SpanEvent;
    const spanB = captured.find((e) => e.user_id === "user_B") as SpanEvent;
    expect(spanA.trace_id).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(spanA.session_id).toBe("sess_user_A");
    expect(spanB.trace_id).toBe("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    expect(spanB.session_id).toBe("sess_user_B");
  });

  it("nests child spans, records errors, and re-throws the original error", async () => {
    const captured: TelemetryEvent[] = [];
    const client = new NodeTelemetryClient({
      service: "api",
      sender: async (events) => {
        captured.push(...events);
        return true;
      }
    });

    await expect(
      runWithTrace({ traceId: "11111111111111111111111111111111", spanId: "0000000000000001" }, () =>
        withSpan({ name: "parent", kind: "internal", client }, async () => {
          await withSpan({ name: "child_fail", kind: "db", client }, async () => {
            throw new Error("DB connection reset");
          });
        })
      )
    ).rejects.toThrow("DB connection reset");

    await client.flush();
    expect(captured).toHaveLength(2);
    const child = captured.find((e) => (e as SpanEvent).name === "child_fail") as SpanEvent;
    const parent = captured.find((e) => (e as SpanEvent).name === "parent") as SpanEvent;
    expect(child.status).toBe("error");
    expect(child.parent_span_id).toBe(parent.span_id);
    expect(child.trace_id).toBe(parent.trace_id);
  });

  it("middleware extracts traceparent, echoes headers, and emits root span once", async () => {
    const captured: TelemetryEvent[] = [];
    const client = new NodeTelemetryClient({
      service: "express-app",
      sender: async (events) => {
        captured.push(...events);
        return true;
      }
    });

    const mw = createHttpMiddleware({ client });
    const resHeaders = new Map<string, string>();
    const emitter = new EventEmitter();
    const res = {
      statusCode: 201,
      setHeader: (k: string, v: string) => resHeaders.set(k.toLowerCase(), v),
      on: (ev: "finish" | "close", fn: () => void) => emitter.on(ev, fn)
    };

    const incomingTrace = "22222222222222222222222222222222";
    mw(
      {
        method: "POST",
        url: "/api/orders?dryRun=true",
        headers: {
          traceparent: `00-${incomingTrace}-3333333333333333-01`,
          "x-session-id": "sess_99"
        }
      },
      res,
      () => {
        expect(getActiveTrace()?.traceId).toBe(incomingTrace);
        emitter.emit("finish");
        emitter.emit("close"); // must not emit duplicate root span
      }
    );

    await client.flush();
    expect(resHeaders.get("x-trace-id")).toBe(incomingTrace);
    expect(captured).toHaveLength(1);
    const root = captured[0] as SpanEvent;
    expect(root.route).toBe("/api/orders");
    expect(root.http_status).toBe(201);
    expect(root.session_id).toBe("sess_99");
  });

  describe("auto-http tracing", () => {
    afterEach(() => {
      resetAutoHttpTracing();
      resetNodeTelemetry();
    });

    it("normalizes dynamic ID segments to [id]", () => {
      expect(normalizeRoutePath("/api/orders/507f1f77bcf86cd799439011")).toBe("/api/orders/[id]");
      expect(
        normalizeRoutePath("/api/users/550e8400-e29b-41d4-a716-446655440000/posts/42")
      ).toBe("/api/users/[id]/posts/[id]");
      expect(
        normalizeRoutePath("/api/tokens/0123456789abcdef0123456789abcdef")
      ).toBe("/api/tokens/[id]");
      expect(normalizeRoutePath("/api/health")).toBe("/api/health");
      expect(normalizeRoutePath("/")).toBe("/");
    });

    it("auto-traces HTTP requests, skips static/ingest paths, and links child spans", async () => {
      const captured: TelemetryEvent[] = [];
      const client = new NodeTelemetryClient({
        service: "auto-api",
        sender: async (events) => {
          captured.push(...events);
          return true;
        }
      });

      expect(installAutoHttpTracing({ client, pathPrefix: "/api/" })).toBe(true);
      expect(installAutoHttpTracing({ client, pathPrefix: "/api/" })).toBe(false);
      expect(isAutoHttpTracingInstalled()).toBe(true);

      const server = http.createServer((req, res) => {
        if (req.url?.startsWith("/api/orders/")) {
          void withSpan({ name: "db.findOne orders", kind: "db", client }, async () => {
            await new Promise((r) => setTimeout(r, 2));
          }).then(() => {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
          });
          return;
        }
        res.writeHead(200);
        res.end("ok");
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;

      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/orders/507f1f77bcf86cd799439011`);
        expect(res.status).toBe(200);
        const echoedTraceId = res.headers.get("x-trace-id");
        expect(echoedTraceId).toMatch(/^[0-9a-f]{32}$/);
        expect(res.headers.get("traceparent")).toContain(echoedTraceId!);

        // Should be skipped (self-ingest, Next static assets, non-/api/ path)
        await fetch(`http://127.0.0.1:${port}/api/v1/ingest`);
        await fetch(`http://127.0.0.1:${port}/_next/static/chunk.js`);
        await fetch(`http://127.0.0.1:${port}/about`);

        await new Promise((r) => setTimeout(r, 15));
        await client.flush();

        const spans = captured.filter((e): e is SpanEvent => e.type === "span");
        expect(spans).toHaveLength(2);
        const root = spans.find((s) => s.kind === "http");
        const db = spans.find((s) => s.kind === "db");
        expect(root?.trace_id).toBe(echoedTraceId);
        expect(root?.route).toBe("/api/orders/[id]");
        expect(root?.name).toBe("GET /api/orders/[id]");
        expect(root?.http_status).toBe(200);
        expect(root?.parent_span_id).toBeUndefined();
        expect(db?.trace_id).toBe(echoedTraceId);
        expect(db?.parent_span_id).toBe(root?.span_id);
        expect(res.headers.get("traceparent")).toBe(`00-${echoedTraceId}-${root?.span_id}-01`);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
