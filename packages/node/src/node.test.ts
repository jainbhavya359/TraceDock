import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import type { SpanEvent, TelemetryEvent } from "@tracedock/core";
import {
  NodeTelemetryClient,
  createHttpMiddleware,
  getActiveTrace,
  getOutgoingTraceHeaders,
  runWithTrace,
  setTraceUser,
  withSpan
} from "./index.js";

describe("@tracedock/node", () => {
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
});
