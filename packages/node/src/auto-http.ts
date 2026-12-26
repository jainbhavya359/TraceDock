/**
 * @tracedock-dev/node — Zero-wrapper automatic HTTP request tracing.
 *
 * Patches `http.Server.prototype.emit` idempotently (via `Symbol.for` on
 * `globalThis`) so every incoming Node/Next.js/Express request automatically
 * gets:
 * - W3C `traceparent` / `x-trace-id` / `x-session-id` / `x-visitor-id` extraction
 * - Bound `AsyncLocalStorage` context (so Mongoose & `tracedFetch` child spans
 *   join the exact same waterfall without wrapping individual route handlers!)
 * - Normalized root HTTP span (`GET /api/orders/[id]`)
 * - Echoed `x-trace-id` & `traceparent` response headers
 *
 * Safety guarantees:
 * - Skips static assets, HMR sockets, and `/api/v1/ingest` to prevent noise or loops.
 * - Never throws or interferes with host routing/error handling.
 * - Coordinates with `withTelemetry()` via `hasAutoHttpRoot` to avoid duplicate spans.
 */
import type * as HttpTypes from "node:http";
import { extractTraceContext, formatTraceparent, generateSpanId } from "@tracedock-dev/core";
import { getNodeTelemetry, type NodeTelemetryClient } from "./client.js";
import { runWithTrace } from "./context.js";
import { startSpan, type ActiveSpanHandle } from "./span.js";

function loadNodeHttp(): typeof HttpTypes | null {
  if (typeof process === "undefined") return null;
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return null;
  try {
    // Use Node 22's built-in loader so Edge bundlers (Turbopack/Webpack) never
    // statically analyze or choke on `node:http` inside `instrumentation.ts`.
    const proc = process as unknown as {
      getBuiltinModule?: (id: string) => typeof HttpTypes | undefined;
    };
    if (typeof proc.getBuiltinModule === "function") {
      const mod = proc.getBuiltinModule("node:http");
      if (mod?.Server?.prototype) return mod;
    }
  } catch {
    // Running outside Node.js or in Edge runtime.
  }
  return null;
}

const AUTO_HTTP_KEY = Symbol.for("tracedock.node.autoHttpInstalled");
const AUTO_HTTP_ORIG_EMIT_KEY = Symbol.for("tracedock.node.autoHttpOrigEmit");

const STATIC_EXT_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|txt|xml|webmanifest)$/i;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX_RE = /^[0-9a-f]{32,}$/i;
const NUMERIC_ID_RE = /^\d+$/;

export interface AutoHttpTracingOptions {
  client?: NodeTelemetryClient | undefined;
  /** Only auto-trace paths starting with this prefix (e.g. `"/api/"` for Next.js API routes). */
  pathPrefix?: string | undefined;
  /** Custom predicate to include/exclude a pathname. */
  shouldTrace?: ((pathname: string, method: string) => boolean) | undefined;
  /** Optional custom route normalizer. */
  normalizeRoute?: ((pathname: string) => string) | undefined;
}

/**
 * Collapses high-cardinality ID segments (Mongo ObjectIds, UUIDs, numeric IDs,
 * long hex tokens) into `[id]` so route metrics aggregate cleanly.
 */
export function normalizeRoutePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  const parts = pathname.split("/");
  const normalized = parts.map((seg) => {
    if (!seg) return seg;
    if (
      OBJECT_ID_RE.test(seg) ||
      UUID_RE.test(seg) ||
      NUMERIC_ID_RE.test(seg) ||
      LONG_HEX_RE.test(seg)
    ) {
      return "[id]";
    }
    return seg;
  });
  return normalized.join("/") || "/";
}

function defaultShouldTrace(pathname: string, pathPrefix?: string): boolean {
  if (!pathname) return false;
  if (
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/__nextjs") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt" ||
    pathname === "/api/v1/ingest" ||
    pathname.startsWith("/api/v1/ingest/") ||
    STATIC_EXT_RE.test(pathname)
  ) {
    return false;
  }
  if (pathPrefix && !pathname.startsWith(pathPrefix)) {
    return false;
  }
  return true;
}

function getHeaderValue(
  headers: HttpTypes.IncomingHttpHeaders,
  name: string
): string | null {
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return typeof raw === "string" ? raw : null;
}

function extractPathname(url: string | undefined): string {
  if (!url) return "/";
  const qIdx = url.indexOf("?");
  const rawPath = qIdx >= 0 ? url.slice(0, qIdx) : url;
  if (rawPath.startsWith("http://") || rawPath.startsWith("https://")) {
    try {
      return new URL(rawPath).pathname;
    } catch {
      return "/";
    }
  }
  return rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
}

interface AutoHttpGlobal {
  [AUTO_HTTP_KEY]?: boolean;
  [AUTO_HTTP_ORIG_EMIT_KEY]?: (event: string | symbol, ...args: unknown[]) => boolean;
}

/**
 * Idempotently installs automatic HTTP request tracing on Node's `http.Server`.
 * Returns `true` if installed on this call, `false` if already installed.
 */
export function installAutoHttpTracing(options: AutoHttpTracingOptions = {}): boolean {
  const httpMod = loadNodeHttp();
  if (!httpMod) return false;

  const g = globalThis as unknown as AutoHttpGlobal;
  if (g[AUTO_HTTP_KEY]) return false;
  g[AUTO_HTTP_KEY] = true;

  const proto = httpMod.Server.prototype as unknown as {
    emit: (event: string | symbol, ...args: unknown[]) => boolean;
  };
  const origEmit = proto.emit;
  g[AUTO_HTTP_ORIG_EMIT_KEY] = origEmit;

  proto.emit = function tracedHttpEmit(this: HttpTypes.Server, event: string | symbol, ...args: unknown[]): boolean {
    if (event !== "request" || args.length < 2) {
      return origEmit.apply(this, [event, ...args]);
    }

    const req = args[0] as HttpTypes.IncomingMessage;
    const res = args[1] as HttpTypes.ServerResponse;
    const method = (req?.method ?? "GET").toUpperCase();
    const pathname = extractPathname(req?.url);

    const traceAllowed = options.shouldTrace
      ? options.shouldTrace(pathname, method)
      : defaultShouldTrace(pathname, options.pathPrefix);

    if (!traceAllowed || !req || !res) {
      return origEmit.apply(this, [event, ...args]);
    }

    let extracted;
    try {
      extracted = extractTraceContext({
        get: (name) => getHeaderValue(req.headers, name)
      });
    } catch {
      return origEmit.apply(this, [event, ...args]);
    }

    const client = options.client ?? getNodeTelemetry();
    const rootSpanId = generateSpanId();
    const sampled = extracted.sampled ?? true;
    let route = options.normalizeRoute
      ? options.normalizeRoute(pathname)
      : normalizeRoutePath(pathname);

    try {
      if (!res.headersSent && typeof res.setHeader === "function") {
        res.setHeader("x-trace-id", extracted.traceId);
        res.setHeader("traceparent", formatTraceparent(extracted.traceId, rootSpanId, sampled));
      }
    } catch {
      // Response headers immutable or already sent.
    }

    let activeSpan: ActiveSpanHandle | undefined;

    return runWithTrace(
      {
        traceId: extracted.traceId,
        spanId: rootSpanId,
        parentSpanId: extracted.parentSpanId,
        sessionId: extracted.sessionId,
        visitorId: extracted.visitorId,
        sampled,
        hasAutoHttpRoot: true,
        updateAutoRoute: (explicitRoute: string) => {
          if (!explicitRoute) return;
          route = explicitRoute;
          activeSpan?.setRoute?.(explicitRoute, `${method} ${explicitRoute}`);
        }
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
        activeSpan = span;

        let finalized = false;
        const finish = () => {
          if (finalized) return;
          finalized = true;
          try {
            // Reflect any explicit route refinement passed by `withTelemetry`.
            span.setRoute?.(route, `${method} ${route}`);
            span.setAttribute("http.route", route);
            span.setHttpStatus(res.statusCode || 200);
          } catch {
            // Zero host-app impact.
          }
          span.end();
          // Serverless runtimes (e.g. Vercel) freeze background timers once the response completes.
          if (typeof process !== "undefined" && process.env.VERCEL) {
            void client.flush();
          }
        };

        res.once("finish", finish);
        res.once("close", finish);

        return origEmit.apply(this, [event, ...args]);
      }
    );
  };

  return true;
}

/**
 * Helper to check whether auto HTTP tracing is active (useful for tests/diagnostics).
 */
export function isAutoHttpTracingInstalled(): boolean {
  return Boolean((globalThis as unknown as AutoHttpGlobal)[AUTO_HTTP_KEY]);
}

/**
 * Restores the original `http.Server.prototype.emit` handler (intended for unit tests).
 */
export function resetAutoHttpTracing(): void {
  const g = globalThis as unknown as AutoHttpGlobal;
  if (!g[AUTO_HTTP_KEY]) return;
  const origEmit = g[AUTO_HTTP_ORIG_EMIT_KEY];
  const httpMod = loadNodeHttp();
  if (origEmit && httpMod) {
    (httpMod.Server.prototype as unknown as { emit: typeof origEmit }).emit = origEmit;
  }
  delete g[AUTO_HTTP_ORIG_EMIT_KEY];
  g[AUTO_HTTP_KEY] = false;
}
