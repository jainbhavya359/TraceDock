import { afterEach, describe, expect, it, vi } from "vitest";
import type { ErrorEvent, SpanEvent, TelemetryEvent } from "@tracedock-dev/core";
import {
  NodeTelemetryClient,
  initNodeTelemetry,
  resetAutoHttpTracing,
  resetNodeTelemetry,
  runWithTrace,
  startSpan
} from "@tracedock-dev/node";
import {
  attachMongooseTelemetry,
  createTracedFetch,
  onRequestError,
  withTelemetry,
  type MongooseSchemaLike
} from "./index.js";

function createFakeMongoose() {
  type PreFn = (this: Record<string, unknown>, next?: (err?: unknown) => void) => void;
  type PostOkFn = (this: Record<string, unknown>, res: unknown, next: (err?: unknown) => void) => void;
  type PostErrFn = (
    this: Record<string, unknown>,
    err: unknown,
    res: unknown,
    next: (err?: unknown) => void
  ) => void;

  const preHooks = new Map<string, PreFn[]>();
  const postOkHooks = new Map<string, PostOkFn[]>();
  const postErrHooks = new Map<string, PostErrFn[]>();

  const schema: MongooseSchemaLike = {
    pre(hook, fn) {
      const hooks = Array.isArray(hook) ? hook : [hook];
      for (const h of hooks) {
        const list = preHooks.get(h) ?? [];
        list.push(fn as PreFn);
        preHooks.set(h, list);
      }
    },
    post(hook, fn) {
      const hooks = Array.isArray(hook) ? hook : [hook];
      for (const h of hooks) {
        if (fn.length === 3) {
          const list = postErrHooks.get(h) ?? [];
          list.push(fn as PostErrFn);
          postErrHooks.set(h, list);
        } else {
          const list = postOkHooks.get(h) ?? [];
          list.push(fn as PostOkFn);
          postOkHooks.set(h, list);
        }
      }
    }
  };

  const mongoose = {
    connection: {} as { _tracedockAttached?: boolean },
    plugin(fn: (s: MongooseSchemaLike) => void) {
      fn(schema);
    },
    async runHook(op: string, ctx: Record<string, unknown>, error?: Error) {
      for (const pre of preHooks.get(op) ?? []) {
        pre.call(ctx, () => {});
      }
      if (error) {
        for (const postErr of postErrHooks.get(op) ?? []) {
          postErr.call(ctx, error, undefined, () => {});
        }
      } else {
        for (const postOk of postOkHooks.get(op) ?? []) {
          postOk.call(ctx, {}, () => {});
        }
      }
    }
  };

  return mongoose;
}

describe("@tracedock-dev/nextjs", () => {
  it("links HTTP route, Mongoose aggregate/error spans, and tracedFetch under one trace_id", async () => {
    const captured: TelemetryEvent[] = [];
    const client = new NodeTelemetryClient({
      service: "next-app",
      sender: async (events) => {
        captured.push(...events);
        return true;
      }
    });

    const mongoose = createFakeMongoose();
    attachMongooseTelemetry(mongoose, { client });
    // Second call must be idempotent (no duplicate hooks across hot reload).
    attachMongooseTelemetry(mongoose, { client });

    let externalHeaders = new Headers();
    let thirdPartyHeaders = new Headers();
    const tracedFetch = createTracedFetch(
      async (input, init) => {
        const url = String(input);
        if (url.includes("internal.local")) externalHeaders = new Headers(init?.headers);
        else thirdPartyHeaders = new Headers(init?.headers);
        return new Response("ok", { status: 200 });
      },
      { client, propagateOrigins: ["https://internal.local"] }
    );

    const flushTasks: Array<() => void | Promise<void>> = [];
    const handler = withTelemetry(
      async () => {
        await mongoose.runHook("aggregate", { _model: { collection: { name: "invoices" } } });
        await mongoose.runHook(
          "find",
          { op: "find", mongooseCollection: { name: "users" } },
          new Error("query timeout")
        );
        await tracedFetch("https://internal.local/billing");
        await tracedFetch("https://api.stripe.com/v1/customers");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      {
        client,
        route: "/api/invoices",
        scheduleFlush: (fn) => flushTasks.push(fn)
      }
    );

    const incomingTrace = "44444444444444444444444444444444";
    const res = await handler(
      new Request("https://app.local/api/invoices", {
        headers: { "x-trace-id": incomingTrace, "x-session-id": "sess_next_1" }
      })
    );

    expect(res.headers.get("x-trace-id")).toBe(incomingTrace);
    expect(flushTasks).toHaveLength(1);
    await flushTasks[0]!();
    await client.flush();

    const spans = captured.filter((e): e is SpanEvent => e.type === "span");
    expect(spans).toHaveLength(5);
    expect(spans.every((s) => s.trace_id === incomingTrace)).toBe(true);
    expect(spans.every((s) => s.session_id === "sess_next_1")).toBe(true);

    const agg = spans.find((s) => s.db_operation === "aggregate");
    expect(agg?.db_collection).toBe("invoices");

    const failedFind = spans.find((s) => s.db_operation === "find");
    expect(failedFind?.status).toBe("error");
    expect(failedFind?.db_collection).toBe("users");

    // Propagates to allowlisted internal origin only, NOT third-party Stripe!
    expect(externalHeaders.get("x-trace-id")).toBe(incomingTrace);
    expect(externalHeaders.get("x-session-id")).toBe("sess_next_1");
    expect(thirdPartyHeaders.get("x-session-id")).toBeNull();
  });

  it("captures unhandled route errors and returns safe 500 JSON with trace_id", async () => {
    const captured: TelemetryEvent[] = [];
    const client = new NodeTelemetryClient({
      service: "next-app",
      sender: async (events) => {
        captured.push(...events);
        return true;
      }
    });

    const handler = withTelemetry(
      async () => {
        throw new Error("Sensitive internal DB failure");
      },
      { client, route: "/api/boom", scheduleFlush: vi.fn() }
    );

    const res = await handler(new Request("https://app.local/api/boom"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; trace_id: string };
    expect(body.error).toBe("Internal Server Error");
    expect(body.trace_id).toBe(res.headers.get("x-trace-id"));

    await client.flush();
    const errEvent = captured.find((e): e is ErrorEvent => e.type === "error");
    expect(errEvent?.message).toBe("Sensitive internal DB failure");
    expect(errEvent?.trace_id).toBe(body.trace_id);
  });

  describe("auto-trace coordination and onRequestError", () => {
    afterEach(() => {
      resetAutoHttpTracing();
      resetNodeTelemetry();
    });

    it("does not emit a duplicate HTTP span when hasAutoHttpRoot is active and refines route name", async () => {
      const captured: TelemetryEvent[] = [];
      const client = new NodeTelemetryClient({
        service: "next-app",
        sender: async (events) => {
          captured.push(...events);
          return true;
        }
      });

      const handler = withTelemetry(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
        { client, route: "/api/orders/[id]", scheduleFlush: vi.fn() }
      );

      let autoSpan = undefined as ReturnType<typeof startSpan> | undefined;
      const res = await runWithTrace(
        {
          traceId: "55555555555555555555555555555555",
          spanId: "6666666666666666",
          hasAutoHttpRoot: true,
          updateAutoRoute: (explicitRoute) => {
            autoSpan?.setRoute?.(explicitRoute, `GET ${explicitRoute}`);
          }
        },
        async () => {
          autoSpan = startSpan({
            name: "GET /api/orders/123",
            kind: "http",
            httpMethod: "GET",
            route: "/api/orders/123",
            client
          });
          const response = await handler(new Request("https://app.local/api/orders/123"));
          autoSpan.setHttpStatus(response.status);
          autoSpan.end();
          return response;
        }
      );

      expect(res.headers.get("x-trace-id")).toBe("55555555555555555555555555555555");
      await client.flush();

      const spans = captured.filter((e): e is SpanEvent => e.type === "span");
      expect(spans).toHaveLength(1);
      expect(spans[0]?.route).toBe("/api/orders/[id]");
      expect(spans[0]?.name).toBe("GET /api/orders/[id]");
    });

    it("captures unhandled errors via onRequestError with normalized route", async () => {
      const captured: TelemetryEvent[] = [];
      const client = initNodeTelemetry({
        service: "next-app",
        sender: async (events) => {
          captured.push(...events);
          return true;
        }
      });

      onRequestError(
        new Error("Unhandled RSC boom"),
        { path: "/orders/507f1f77bcf86cd799439011", method: "GET", headers: {} },
        { routerKind: "App Router", routeType: "render" }
      );

      await client.flush();
      const errEvent = captured.find((e): e is ErrorEvent => e.type === "error");
      expect(errEvent?.message).toBe("Unhandled RSC boom");
      expect(errEvent?.route).toBe("/orders/[id]");
      expect(errEvent?.http_status).toBe(500);
      expect(errEvent?.attributes?.["next.router_kind"]).toBe("App Router");
      expect(errEvent?.attributes?.["next.route_type"]).toBe("render");
    });
  });
});
