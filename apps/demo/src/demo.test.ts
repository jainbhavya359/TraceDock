import { describe, expect, it } from "vitest";
import { REDACTED, type ErrorEvent, type SpanEvent, type TelemetryEvent } from "@tracedock-dev/core";
import { createDemoClient, createDemoHandlers } from "./server";

describe("demo app integration", () => {
  it("emits linked N+1 staircase spans under one trace_id", async () => {
    const captured: TelemetryEvent[] = [];
    const client = createDemoClient(async (events) => {
      captured.push(...events);
      return true;
    });

    const handlers = createDemoHandlers(client);
    const res = await handlers.customersNPlusOne(
      new Request("http://localhost:3000/api/customers", {
        headers: { "x-session-id": "sess_demo" }
      })
    );
    await new Promise((r) => setTimeout(r, 20));
    await client.flush();

    expect(res.status).toBe(200);
    const traceId = res.headers.get("x-trace-id");
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);

    const spans = captured.filter((e): e is SpanEvent => e.type === "span");
    expect(spans.length).toBe(11); // 1 root HTTP + 10 N+1 DB spans
    expect(spans.every((s) => s.trace_id === traceId)).toBe(true);
  });

  it("redacts PII/secrets on failing checkout error while keeping trace linkage", async () => {
    const captured: TelemetryEvent[] = [];
    const client = createDemoClient(async (events) => {
      captured.push(...events);
      return true;
    });

    const handlers = createDemoHandlers(client);
    const res = await handlers.failingCheckout(
      new Request("http://localhost:3000/api/checkout", { method: "POST" })
    );
    await new Promise((r) => setTimeout(r, 20));
    await client.flush();

    expect(res.status).toBe(500);
    const err = captured.find((e): e is ErrorEvent => e.type === "error");
    expect(err?.trace_id).toBe(res.headers.get("x-trace-id"));
    expect(err?.message).not.toContain("buyer@acme.example");
    expect(err?.message).not.toContain("sk_live_secretvalue12345");
    expect(err?.message).toContain(REDACTED);
  });
});
