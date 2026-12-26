/**
 * @tracedock-dev/node — AsyncLocalStorage trace context propagation.
 *
 * Why `AsyncLocalStorage` is the backbone of server tracing:
 * In Node.js, a single event loop interleaves thousands of concurrent requests.
 * Without `AsyncLocalStorage`, a DB plugin cannot know which HTTP request
 * triggered a query (the exact reason ad-hoc loggers emit orphan `db_query` logs
 * with no `trace_id`). Node's built-in `AsyncLocalStorage` carries the active
 * trace context invisibly across `await`, `Promise.all`, timers, and DB calls.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { formatTraceparent } from "@tracedock-dev/core";

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string | undefined;
  sessionId?: string | undefined;
  visitorId?: string | undefined;
  userId?: string | undefined;
  sampled?: boolean | undefined;
  /** Internal flag set when `installAutoHttpTracing` already created the root HTTP span. */
  hasAutoHttpRoot?: boolean | undefined;
  /** Optional updater allowing explicit `withTelemetry({ route })` to refine the auto root span. */
  updateAutoRoute?: ((route: string) => void) | undefined;
}

const STORAGE_KEY = Symbol.for("tracedock.node.traceStorage");
const g = globalThis as unknown as {
  [STORAGE_KEY]?: AsyncLocalStorage<TraceContext>;
};
const storage = (g[STORAGE_KEY] ??= new AsyncLocalStorage<TraceContext>());

/**
 * Runs `fn` inside a bound trace context. Every async operation spawned inside
 * `fn` sees this context via `getActiveTrace()`.
 */
export function runWithTrace<T>(context: TraceContext, fn: () => T): T {
  return storage.run(context, fn);
}

/**
 * Returns the active request's trace context, or `undefined` outside a trace.
 */
export function getActiveTrace(): TraceContext | undefined {
  return storage.getStore();
}

/**
 * Attaches an authenticated `user_id` to the active request trace (e.g., right
 * after auth middleware resolves the signed-in user).
 */
export function setTraceUser(userId: string): void {
  const ctx = storage.getStore();
  if (ctx) {
    ctx.userId = userId;
  }
}

/**
 * Builds standard propagation headers for outbound HTTP requests so downstream
 * services join the exact same trace waterfall.
 */
export function getOutgoingTraceHeaders(): Record<string, string> {
  const ctx = storage.getStore();
  if (!ctx) return {};

  const headers: Record<string, string> = {
    traceparent: formatTraceparent(ctx.traceId, ctx.spanId, ctx.sampled ?? true),
    "x-trace-id": ctx.traceId
  };
  if (ctx.sessionId) headers["x-session-id"] = ctx.sessionId;
  if (ctx.visitorId) headers["x-visitor-id"] = ctx.visitorId;
  return headers;
}
