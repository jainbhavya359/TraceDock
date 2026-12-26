/**
 * @tracedock-dev/node — Span timing helpers (`startSpan` / `withSpan`).
 *
 * Why `performance.now()` for duration + `Date.now()` for `start_ms`:
 * `performance.now()` is monotonic (immune to NTP clock jumps that can produce
 * negative durations), while `Date.now()` anchors the span cleanly on the wall
 * clock timeline in the dashboard waterfall.
 */
import {
  TRACEDOCK_PROTOCOL_VERSION,
  computeErrorFingerprint,
  generateEventId,
  generateSpanId,
  generateTraceId,
  type SpanEvent,
  type SpanKind,
  type TelemetryAttributes
} from "@tracedock-dev/core";
import { getNodeTelemetry, type NodeTelemetryClient } from "./client.js";
import { getActiveTrace, runWithTrace } from "./context.js";

export interface SpanOptions {
  name: string;
  kind: SpanKind;
  client?: NodeTelemetryClient | undefined;
  /** Optional explicit span ID (used by root HTTP adapters so `traceparent` matches `span_id`). */
  spanId?: string | undefined;
  /** Optional explicit parent span ID (overrides `getActiveTrace().spanId` when creating root spans). */
  parentSpanId?: string | undefined;
  httpMethod?: string | undefined;
  route?: string | undefined;
  dbSystem?: string | undefined;
  dbCollection?: string | undefined;
  dbOperation?: string | undefined;
  externalHost?: string | undefined;
  attributes?: TelemetryAttributes | undefined;
}

export interface ActiveSpanHandle {
  traceId: string;
  spanId: string;
  parentSpanId: string | undefined;
  setStatus(status: "ok" | "error", error?: unknown): void;
  setHttpStatus(statusCode: number): void;
  setRoute?(route: string, name?: string): void;
  setAttribute(key: string, value: string | number | boolean | null): void;
  end(): void;
}

/**
 * Starts a manual span linked to the active `AsyncLocalStorage` trace.
 */
export function startSpan(options: SpanOptions): ActiveSpanHandle {
  const client = options.client ?? getNodeTelemetry();
  const parent = getActiveTrace();
  const traceId = parent?.traceId ?? generateTraceId();
  const spanId = options.spanId ?? generateSpanId();
  const parentSpanId =
    options.spanId !== undefined ? options.parentSpanId : (options.parentSpanId ?? parent?.spanId);
  const startWallMs = Date.now();
  const startPerf = performance.now();

  let ended = false;
  let route = options.route;
  let spanName = options.name;
  let status: "ok" | "error" = "ok";
  let httpStatus: number | undefined;
  let errorMessage: string | undefined;
  let fingerprint: string | undefined;
  const attrs: TelemetryAttributes = { ...(options.attributes ?? {}) };

  return {
    traceId,
    spanId,
    parentSpanId,
    setStatus(nextStatus, error) {
      status = nextStatus;
      if (error !== undefined) {
        const err = error instanceof Error ? error : new Error(String(error));
        errorMessage = err.message;
        fingerprint = computeErrorFingerprint({
          errorName: err.name || "Error",
          message: err.message,
          stack: err.stack,
          route
        });
      }
    },
    setHttpStatus(statusCode) {
      httpStatus = statusCode;
      if (statusCode >= 500) status = "error";
    },
    setRoute(nextRoute, nextName) {
      if (nextRoute) route = nextRoute;
      if (nextName) spanName = nextName;
    },
    setAttribute(key, value) {
      attrs[key] = value;
    },
    end() {
      if (ended) return;
      ended = true;

      const durationMs = Math.max(0, Math.round((performance.now() - startPerf) * 100) / 100);
      const event: SpanEvent = {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "span",
        ts: startWallMs,
        service: client.service,
        trace_id: traceId,
        span_id: spanId,
        name: spanName,
        kind: options.kind,
        start_ms: startWallMs,
        duration_ms: durationMs,
        status,
        ...(parentSpanId ? { parent_span_id: parentSpanId } : {}),
        ...(parent?.sessionId ? { session_id: parent.sessionId } : {}),
        ...(parent?.visitorId ? { visitor_id: parent.visitorId } : {}),
        ...(parent?.userId ? { user_id: parent.userId } : {}),
        ...(options.httpMethod ? { http_method: options.httpMethod } : {}),
        ...(route ? { route } : {}),
        ...(httpStatus !== undefined ? { http_status: httpStatus } : {}),
        ...(options.dbSystem ? { db_system: options.dbSystem } : {}),
        ...(options.dbCollection ? { db_collection: options.dbCollection } : {}),
        ...(options.dbOperation ? { db_operation: options.dbOperation } : {}),
        ...(options.externalHost ? { external_host: options.externalHost } : {}),
        ...(errorMessage ? { error_message: errorMessage } : {}),
        ...(fingerprint ? { fingerprint } : {}),
        ...(Object.keys(attrs).length > 0 ? { attributes: attrs } : {})
      };

      client.record(event);
    }
  };
}

/**
 * Runs an async/sync callback inside a child `AsyncLocalStorage` span.
 * Automatically times success and failure, preserving original thrown errors.
 */
export async function withSpan<T>(
  options: SpanOptions,
  fn: (span: ActiveSpanHandle) => Promise<T> | T
): Promise<T> {
  const parent = getActiveTrace();
  const handle = startSpan(options);

  return runWithTrace(
    {
      traceId: handle.traceId,
      spanId: handle.spanId,
      parentSpanId: handle.parentSpanId,
      sessionId: parent?.sessionId,
      visitorId: parent?.visitorId,
      userId: parent?.userId,
      sampled: parent?.sampled
    },
    async () => {
      try {
        const result = await fn(handle);
        return result;
      } catch (err) {
        handle.setStatus("error", err);
        throw err;
      } finally {
        handle.end();
      }
    }
  );
}
