/**
 * @tracedock/dashboard — Framework-agnostic HTTP ingestion & query service.
 *
 * Why pure Web `Request`/`Response` handlers:
 * Next.js App Router, Cloudflare Workers, Bun, and modern Node HTTP adapters
 * all speak Web `Request`/`Response`. Keeping business logic here lets Vitest
 * exercise the real HTTP contract in milliseconds and keeps Phase 6 Next.js
 * route handlers as tiny 3-line wrappers.
 */
import { redactEvent, validateBatch } from "@tracedock/core";
import {
  authenticateIngest,
  authenticateRead,
  isOriginAllowed,
  type TokenBucketRateLimiter
} from "./auth.js";
import type { DashboardConfig } from "./config.js";
import { MS_PER_DAY } from "./storage/stats.js";
import type { TelemetryStore, TimeRangeQuery } from "./storage/types.js";

export interface ServiceDeps {
  store: TelemetryStore;
  config: DashboardConfig;
  rateLimiter?: TokenBucketRateLimiter;
}

export type QueryEndpoint =
  | "services"
  | "overview"
  | "routes"
  | "traces"
  | "trace"
  | "errors"
  | "error"
  | "pages"
  | "retention"
  | "impact";

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders
    }
  });
}

function corsHeaders(origin: string | null, allowedOrigins: string[]): Record<string, string> {
  if (!origin || !isOriginAllowed(origin, allowedOrigins)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-tracedock-key, authorization",
    "access-control-max-age": "86400",
    vary: "Origin"
  };
}

/**
 * Handles CORS preflight requests from `@tracedock/browser`.
 */
export function handleCorsPreflight(req: Request, config: DashboardConfig): Response {
  const origin = req.headers.get("origin");
  if (!origin || !isOriginAllowed(origin, config.allowedOrigins)) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: corsHeaders(origin, config.allowedOrigins)
  });
}

/**
 * POST /api/v1/ingest
 * Defense-in-depth pipeline:
 *   Method -> Auth + Origin -> Rate Limit -> Byte Cap -> JSON -> Schema -> Server Redact -> Store
 */
export async function handleIngest(req: Request, deps: ServiceDeps): Promise<Response> {
  const origin = req.headers.get("origin");
  const cors = corsHeaders(origin, deps.config.allowedOrigins);

  if (req.method === "OPTIONS") {
    return handleCorsPreflight(req, deps.config);
  }
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405, cors);
  }

  const auth = authenticateIngest(req.headers, deps.config);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, cors);
  }

  if (deps.rateLimiter) {
    const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    const decision = deps.rateLimiter.consume(`${auth.keyFingerprint}:${clientIp}`);
    if (!decision.allowed) {
      return jsonResponse(
        { ok: false, error: "Rate limit exceeded" },
        429,
        {
          ...cors,
          "retry-after": String(decision.retryAfterSeconds),
          "x-ratelimit-remaining": String(decision.remaining)
        }
      );
    }
  }

  const declaredLen = req.headers.get("content-length");
  if (declaredLen) {
    const parsedLen = Number.parseInt(declaredLen, 10);
    if (Number.isFinite(parsedLen) && parsedLen > deps.config.maxBatchBytes) {
      return jsonResponse(
        { ok: false, error: `Payload exceeds max size of ${deps.config.maxBatchBytes} bytes` },
        413,
        cors
      );
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return jsonResponse({ ok: false, error: "Failed to read request body" }, 400, cors);
  }

  const actualBytes = Buffer.byteLength(rawText, "utf8");
  if (actualBytes > deps.config.maxBatchBytes) {
    return jsonResponse(
      { ok: false, error: `Payload exceeds max size of ${deps.config.maxBatchBytes} bytes` },
      413,
      cors
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400, cors);
  }

  const validated = validateBatch(parsedJson, {
    maxEvents: deps.config.maxBatchEvents
  });
  if (!validated.ok) {
    return jsonResponse({ ok: false, error: validated.error }, 400, cors);
  }

  // Defense-in-depth: re-run redaction on the server in case a custom client
  // bypassed the SDK redaction stage.
  const sanitized = validated.value.events.map((event) => redactEvent(event));
  const accepted = deps.store.insertEvents(sanitized);

  return jsonResponse(
    { ok: true, accepted, received: sanitized.length },
    202,
    cors
  );
}

function parseTimeRange(url: URL, nowMs = Date.now()): TimeRangeQuery {
  const rawTo = Number(url.searchParams.get("to"));
  const rawFrom = Number(url.searchParams.get("from"));
  const toMs = Number.isFinite(rawTo) && rawTo > 0 ? rawTo : nowMs;
  const fromMs = Number.isFinite(rawFrom) && rawFrom > 0 ? rawFrom : toMs - 7 * MS_PER_DAY;
  const service = url.searchParams.get("service")?.trim() || undefined;
  return {
    fromMs: Math.min(fromMs, toMs),
    toMs: Math.max(fromMs, toMs),
    ...(service ? { service } : {})
  };
}

/**
 * GET /api/v1/query/*
 */
export function handleQuery(
  req: Request,
  endpoint: QueryEndpoint,
  deps: ServiceDeps,
  idParam?: string
): Response {
  if (req.method !== "GET") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  const auth = authenticateRead(req.headers, deps.config);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  const url = new URL(req.url);
  const range = parseTimeRange(url);

  switch (endpoint) {
    case "services":
      return jsonResponse({ services: deps.store.getServices() });

    case "overview":
      return jsonResponse(deps.store.getOverview(range));

    case "routes":
      return jsonResponse({ routes: deps.store.getRouteMetrics(range) });

    case "traces": {
      const route = url.searchParams.get("route")?.trim() || undefined;
      const onlyErrors = url.searchParams.get("onlyErrors") === "true";
      const rawLimit = Number(url.searchParams.get("limit"));
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50;
      return jsonResponse({
        traces: deps.store.getRecentTraces({
          ...range,
          ...(route ? { route } : {}),
          onlyErrors,
          limit
        })
      });
    }

    case "trace": {
      if (!idParam) return jsonResponse({ ok: false, error: "Missing traceId" }, 400);
      const trace = deps.store.getTrace(idParam);
      if (!trace) return jsonResponse({ ok: false, error: "Trace not found" }, 404);
      return jsonResponse(trace);
    }

    case "errors": {
      const src = url.searchParams.get("source");
      const source = src === "server" || src === "browser" ? src : undefined;
      const rawLimit = Number(url.searchParams.get("limit"));
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50;
      return jsonResponse({
        groups: deps.store.getErrorGroups({
          ...range,
          ...(source ? { source } : {}),
          limit
        })
      });
    }

    case "error": {
      if (!idParam) return jsonResponse({ ok: false, error: "Missing fingerprint" }, 400);
      const detail = deps.store.getErrorGroupDetail(idParam, range);
      if (!detail) return jsonResponse({ ok: false, error: "Error group not found" }, 404);
      return jsonResponse(detail);
    }

    case "pages":
      return jsonResponse({ pages: deps.store.getPageMetrics(range) });

    case "retention":
      return jsonResponse({ cohorts: deps.store.getRetentionCohorts(range) });

    case "impact":
      return jsonResponse({ buckets: deps.store.getImpactCorrelation(range) });
  }
}
