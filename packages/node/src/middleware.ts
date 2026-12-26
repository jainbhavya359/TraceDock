/**
 * @tracedock-dev/node — Express / Connect / generic Node HTTP middleware.
 *
 * Establishes the root `AsyncLocalStorage` trace context, echoes `x-trace-id`
 * and `traceparent` headers on the response, and emits the root HTTP span on
 * response finish/close with zero impact on host routing or error handling.
 */
import { extractTraceContext, formatTraceparent, generateSpanId } from "@tracedock-dev/core";
import { getNodeTelemetry, type NodeTelemetryClient } from "./client.js";
import { runWithTrace } from "./context.js";
import { startSpan } from "./span.js";

export interface HttpRequestLike {
  method?: string | undefined;
  url?: string | undefined;
  originalUrl?: string | undefined;
  path?: string | undefined;
  headers: Record<string, string | string[] | undefined>;
}

export interface HttpResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  on(event: "finish" | "close", listener: () => void): unknown;
}

export interface HttpMiddlewareOptions {
  client?: NodeTelemetryClient | undefined;
  /** Optional normalizer mapping `/api/users/123` -> `/api/users/:id`. */
  routeName?: ((req: HttpRequestLike) => string) | undefined;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | null {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return raw ?? null;
}

function defaultRoute(req: HttpRequestLike): string {
  if (req.path) return req.path;
  const raw = req.originalUrl ?? req.url ?? "/";
  const idx = raw.indexOf("?");
  return idx >= 0 ? raw.slice(0, idx) : raw;
}

export function createHttpMiddleware(options: HttpMiddlewareOptions = {}) {
  return function tracedockMiddleware(
    req: HttpRequestLike,
    res: HttpResponseLike,
    next: (err?: unknown) => void
  ): void {
    const client = options.client ?? getNodeTelemetry();
    const extracted = extractTraceContext({
      get: (name) => getHeader(req.headers, name)
    });

    const rootSpanId = generateSpanId();
    const method = (req.method ?? "GET").toUpperCase();
    const route = options.routeName ? options.routeName(req) : defaultRoute(req);

    try {
      res.setHeader("x-trace-id", extracted.traceId);
      res.setHeader(
        "traceparent",
        formatTraceparent(extracted.traceId, rootSpanId, extracted.sampled ?? true)
      );
    } catch {
      // Headers already sent or immutable response object.
    }

    runWithTrace(
      {
        traceId: extracted.traceId,
        spanId: rootSpanId,
        parentSpanId: extracted.parentSpanId,
        sessionId: extracted.sessionId,
        visitorId: extracted.visitorId,
        sampled: extracted.sampled
      },
      () => {
        const span = startSpan({
          name: `${method} ${route}`,
          kind: "http",
          spanId: rootSpanId,
          parentSpanId: extracted.parentSpanId,
          httpMethod: method,
          route,
          client
        });

        let finalized = false;
        const finish = () => {
          if (finalized) return;
          finalized = true;
          span.setHttpStatus(res.statusCode || 200);
          span.end();
        };

        res.on("finish", finish);
        res.on("close", finish);
        next();
      }
    );
  };
}
