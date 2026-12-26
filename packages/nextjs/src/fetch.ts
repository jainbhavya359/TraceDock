/**
 * @tracedock-dev/nextjs — Instrumented `fetch` wrapper for external call spans.
 *
 * Automatically records `"external"` spans inside the active `AsyncLocalStorage`
 * trace and optionally propagates W3C `traceparent` / `x-trace-id` headers to
 * allowlisted internal origins (never leaks internal session headers to random
 * third-party APIs by default).
 */
import { getOutgoingTraceHeaders, withSpan, type NodeTelemetryClient } from "@tracedock-dev/node";

export interface TracedFetchOptions {
  client?: NodeTelemetryClient | undefined;
  /** Hostnames or origin prefixes allowed to receive `traceparent` & `x-session-id`. */
  propagateOrigins?: string[] | undefined;
}

function resolveUrl(input: string | URL | Request): URL | null {
  try {
    if (input instanceof URL) return input;
    if (typeof input === "string") return new URL(input);
    return new URL(input.url);
  } catch {
    return null;
  }
}

function shouldPropagate(url: URL | null, allowlist: string[] | undefined): boolean {
  if (!url || !allowlist || allowlist.length === 0) return false;
  return allowlist.some((prefix) => url.origin === prefix || url.href.startsWith(prefix));
}

export function createTracedFetch(
  baseFetch: typeof fetch = globalThis.fetch,
  options: TracedFetchOptions = {}
): typeof fetch {
  return async function tracedFetch(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const url = resolveUrl(input);
    const host = url?.host ?? "unknown";
    const path = url?.pathname ?? "/";
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();

    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    if (shouldPropagate(url, options.propagateOrigins)) {
      for (const [k, v] of Object.entries(getOutgoingTraceHeaders())) {
        if (!headers.has(k)) headers.set(k, v);
      }
    }

    return withSpan(
      {
        name: `fetch ${method} ${host}${path}`,
        kind: "external",
        httpMethod: method,
        externalHost: host,
        client: options.client
      },
      async (span) => {
        const res = await baseFetch(input, { ...init, headers });
        span.setHttpStatus(res.status);
        if (!res.ok && res.status >= 500) {
          span.setStatus("error");
        }
        return res;
      }
    );
  };
}
