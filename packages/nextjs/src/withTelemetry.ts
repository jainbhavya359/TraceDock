/**
 * @tracedock-dev/nextjs — Next.js App Router `withTelemetry` & `instrumentation.ts` helpers.
 *
 * Fixes three real-world Next.js serverless pain points:
 * 1. **Unlinked `trace_id`s:** Wraps the handler in `AsyncLocalStorage` so every
 *    Mongoose query and `tracedFetch` inherits the exact same `trace_id` and
 *    `parent_span_id`, and echoes `x-trace-id` + `traceparent` on the response.
 * 2. **Serverless telemetry loss:** Flushes buffered events inside Next.js `after()`
 *    so lambda/serverless containers stay alive long enough to finish sending
 *    events without delaying the user's HTTP response.
 * 3. **Stack-trace leakage:** Returns a safe generic 500 JSON payload in
 *    production while capturing the full fingerprinted error server-side.
 */
import { extractTraceContext, formatTraceparent, generateSpanId } from "@tracedock-dev/core";
import {
  connectTraceDock as connectNodeTraceDock,
  getActiveTrace,
  getNodeTelemetry,
  initNodeTelemetry,
  installShutdownHooks,
  normalizeRoutePath,
  runWithTrace,
  startSpan,
  type AutoHttpTracingOptions,
  type NodeTelemetryClient,
  type NodeTelemetryOptions
} from "@tracedock-dev/node";

export const TRACEDOCK_NEXTJS_VERSION = "0.1.0";

export type FlushScheduler = (task: () => void | Promise<void>) => void;

export interface WithTelemetryOptions {
  /** Override route name (e.g., `/api/orders/[id]` instead of raw dynamic URL). */
  route?: string | undefined;
  /** Override global NodeTelemetryClient (useful in multi-client setups or tests). */
  client?: NodeTelemetryClient | undefined;
  /** Optional custom post-response flush scheduler (defaults to Next.js `after()` if available). */
  scheduleFlush?: FlushScheduler | undefined;
  /** Return generic 500 response on unhandled throw (default: true). */
  catchErrors?: boolean | undefined;
}

type AfterFn = (task: () => void | Promise<void>) => void;

let cachedNextAfter: AfterFn | null | undefined;

async function resolveNextAfter(): Promise<AfterFn | null> {
  if (cachedNextAfter !== undefined) return cachedNextAfter;
  try {
    // Dynamic specifier keeps `next` a true optional peer dependency at build time.
    const moduleName = "next/server";
    const mod = (await import(/* webpackIgnore: true */ moduleName)) as { after?: AfterFn };
    cachedNextAfter = typeof mod.after === "function" ? mod.after : null;
  } catch {
    // Running outside Next.js (Vitest, standalone Node, older Next version).
    cachedNextAfter = null;
  }
  return cachedNextAfter;
}

function scheduleServerlessFlush(client: NodeTelemetryClient, custom?: FlushScheduler): void {
  const flushTask = () => {
    void client.flush();
  };

  if (custom) {
    try {
      custom(flushTask);
      return;
    } catch {
      // Fall through to fire-and-forget.
    }
  }

  void resolveNextAfter()
    .then((afterFn) => {
      if (afterFn) {
        try {
          afterFn(flushTask);
          return;
        } catch {
          // `after()` throws if called outside a request lifecycle; fall back cleanly.
        }
      }
      flushTask();
    })
    .catch(() => {
      flushTask();
    });
}

function appendCorrelationHeaders(
  response: Response,
  traceId: string,
  spanId: string,
  sampled: boolean
): Response {
  const traceparent = formatTraceparent(traceId, spanId, sampled);
  try {
    response.headers.set("x-trace-id", traceId);
    response.headers.set("traceparent", traceparent);
    return response;
  } catch {
    // Some Response objects (e.g., redirected/immutable headers) disallow mutation.
    const headers = new Headers(response.headers);
    headers.set("x-trace-id", traceId);
    headers.set("traceparent", traceparent);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }
}

/**
 * Wraps a Next.js App Router route handler (`GET`, `POST`, etc.).
 * When zero-wrapper auto-tracing (`connectTraceDock`) already created the root
 * HTTP span for this request, `withTelemetry` skips emitting a duplicate span,
 * optionally refines the route name, preserves error capture/safe 500 JSON, and
 * schedules Next.js `after()` flushing.
 */
export function withTelemetry<TReq extends Request = Request, TArgs extends unknown[] = unknown[]>(
  handler: (req: TReq, ...args: TArgs) => Promise<Response> | Response,
  options: WithTelemetryOptions = {}
) {
  return async function tracedRouteHandler(req: TReq, ...args: TArgs): Promise<Response> {
    const client = options.client ?? getNodeTelemetry();
    const active = getActiveTrace();

    let rawPathname = "/";
    try {
      rawPathname = new URL(req.url).pathname;
    } catch {
      rawPathname = req.url || "/";
    }

    if (active?.hasAutoHttpRoot) {
      const effectiveRoute = options.route ?? normalizeRoutePath(rawPathname);
      if (options.route) {
        active.updateAutoRoute?.(options.route);
      }
      const sampled = active.sampled ?? true;

      try {
        const response = await handler(req, ...args);
        return appendCorrelationHeaders(response, active.traceId, active.spanId, sampled);
      } catch (err) {
        client.captureError(err, { route: effectiveRoute, httpStatus: 500, handled: false });

        if (options.catchErrors === false) {
          throw err;
        }

        const message =
          process.env.NODE_ENV === "development" && err instanceof Error ? err.message : undefined;

        const errRes = new Response(
          JSON.stringify({
            error: "Internal Server Error",
            trace_id: active.traceId,
            ...(message ? { message } : {})
          }),
          {
            status: 500,
            headers: { "content-type": "application/json; charset=utf-8" }
          }
        );
        return appendCorrelationHeaders(errRes, active.traceId, active.spanId, sampled);
      } finally {
        scheduleServerlessFlush(client, options.scheduleFlush);
      }
    }

    const extracted = extractTraceContext(req.headers);
    const rootSpanId = generateSpanId();
    const method = (req.method || "GET").toUpperCase();
    const route = options.route ?? rawPathname;
    const sampled = extracted.sampled ?? true;

    return runWithTrace(
      {
        traceId: extracted.traceId,
        spanId: rootSpanId,
        parentSpanId: extracted.parentSpanId,
        sessionId: extracted.sessionId,
        visitorId: extracted.visitorId,
        sampled
      },
      async () => {
        const span = startSpan({
          name: `${method} ${route}`,
          kind: "http",
          spanId: rootSpanId,
          parentSpanId: extracted.parentSpanId,
          httpMethod: method,
          route,
          client
        });

        try {
          const response = await handler(req, ...args);
          span.setHttpStatus(response.status);
          return appendCorrelationHeaders(response, extracted.traceId, rootSpanId, sampled);
        } catch (err) {
          span.setHttpStatus(500);
          span.setStatus("error", err);
          client.captureError(err, { route, httpStatus: 500, handled: false });

          if (options.catchErrors === false) {
            throw err;
          }

          const message =
            process.env.NODE_ENV === "development" && err instanceof Error
              ? err.message
              : undefined;

          const errRes = new Response(
            JSON.stringify({
              error: "Internal Server Error",
              trace_id: extracted.traceId,
              ...(message ? { message } : {})
            }),
            {
              status: 500,
              headers: { "content-type": "application/json; charset=utf-8" }
            }
          );
          return appendCorrelationHeaders(errRes, extracted.traceId, rootSpanId, sampled);
        } finally {
          span.end();
          scheduleServerlessFlush(client, options.scheduleFlush);
        }
      }
    );
  };
}

/**
 * Helper for Next.js `instrumentation.ts` `register()` hook.
 * Automatically skips initialization in the Edge runtime where `node:async_hooks`
 * is unavailable.
 */
export function createInstrumentationRegister(options: NodeTelemetryOptions) {
  return function register(): void {
    if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") {
      return;
    }
    initNodeTelemetry(options);
    installShutdownHooks();
  };
}

/**
 * 2-line Next.js App Router setup for `src/instrumentation.ts`:
 *
 * ```ts
 * import { connectTraceDock } from "@tracedock-dev/nextjs";
 * export const register = connectTraceDock({ key: process.env.TRACEDOCK_KEY! });
 * export { onRequestError } from "@tracedock-dev/nextjs"; // optional: capture unhandled server errors
 * ```
 *
 * Automatically skips the Edge runtime, initializes shared global telemetry,
 * installs shutdown hooks, enables zero-wrapper automatic `/api/*` request
 * tracing (opt out via `autoTrace: false`), and sends a `tracedock.connected`
 * heartbeat so the dashboard shows the project as Connected as soon as the app boots.
 */
export function connectTraceDock(
  options: NodeTelemetryOptions & {
    sendPing?: boolean | undefined;
    autoTrace?: boolean | AutoHttpTracingOptions | undefined;
  }
) {
  return function register(): void {
    if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") {
      return;
    }
    const autoTrace: boolean | AutoHttpTracingOptions =
      options.autoTrace === false
        ? false
        : typeof options.autoTrace === "object"
          ? options.autoTrace.pathPrefix === undefined && !options.autoTrace.shouldTrace
            ? { pathPrefix: "/api/", ...options.autoTrace }
            : options.autoTrace
          : { pathPrefix: "/api/" };
    connectNodeTraceDock({ ...options, autoTrace });
  };
}

/** Structural subset of Next.js 15+ `InstrumentationOnRequestError` `request` argument. */
export interface NextRequestErrorInfo {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/** Structural subset of Next.js 15+ `InstrumentationOnRequestError` `context` argument. */
export interface NextRequestErrorContext {
  routerKind?: string | undefined;
  routePath?: string | undefined;
  routeType?: string | undefined;
  renderSource?: string | undefined;
  revalidateReason?: string | undefined;
  renderType?: string | undefined;
}

/**
 * Next.js 15+ `instrumentation.ts` `onRequestError` hook.
 * Re-export in `src/instrumentation.ts` to capture unhandled route/render errors
 * automatically without wrapping individual handlers:
 *
 * ```ts
 * export { onRequestError } from "@tracedock-dev/nextjs";
 * ```
 */
export function onRequestError(
  err: unknown,
  request: NextRequestErrorInfo,
  context: NextRequestErrorContext
): void {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  try {
    const client = getNodeTelemetry();
    const rawRoute = context?.routePath || request?.path || "/";
    const route = normalizeRoutePath(rawRoute);
    const active = getActiveTrace();

    client.captureError(err, {
      route,
      httpStatus: 500,
      handled: false,
      attributes: {
        ...(request?.method ? { "http.method": request.method.toUpperCase() } : {}),
        ...(context?.routerKind ? { "next.router_kind": context.routerKind } : {}),
        ...(context?.routeType ? { "next.route_type": context.routeType } : {}),
        ...(context?.renderSource ? { "next.render_source": context.renderSource } : {}),
        ...(active?.traceId ? {} : { "next.unlinked": true })
      }
    });
    scheduleServerlessFlush(client);
  } catch {
    // Zero host-app impact guarantee.
  }
}
