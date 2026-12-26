/**
 * @tracedock-dev/browser — Lightweight (<5KB gzipped) zero-dependency client SDK.
 *
 * Captures:
 * - Page views, SPA route transitions, and `pagehide` exit duration
 * - Core Web Vitals (LCP, INP, CLS, TTFB)
 * - Unhandled JS errors & promise rejections
 * - Correlated `fetch` propagation (`traceparent`, `x-trace-id`, `x-session-id`, `x-visitor-id`)
 */
import { sendPayload } from "./beacon.js";
import { getSessionId, getVisitorId, hexId, quickFingerprint } from "./storage.js";
import { observeWebVitals, rateVital } from "./vitals.js";

export const TRACEDOCK_BROWSER_VERSION = "0.1.0";

export const DEFAULT_BROWSER_ENDPOINT = "http://localhost:3001/api/v1/ingest";

export interface BrowserTelemetryOptions {
  endpoint?: string | undefined;
  apiKey?: string | undefined;
  /** Short alias for `apiKey` (accepts a per-project `td_prj_...` key). */
  key?: string | undefined;
  service?: string | undefined;
  env?: string | undefined;
  release?: string | undefined;
  maxBatchSize?: number | undefined;
  flushIntervalMs?: number | undefined;
  /** Disable auto page/error/vital listeners if you want manual-only tracking. */
  autoTrack?: boolean | undefined;
}

interface BaseQueuedEvent {
  v: 1;
  event_id: string;
  ts: number;
  service: string;
  session_id: string;
  visitor_id: string;
  env?: string | undefined;
  release?: string | undefined;
}

interface QueuedEvent extends BaseQueuedEvent {
  type: "page" | "vital" | "error" | "custom";
  [key: string]: unknown;
}

export interface BrowserTelemetryClient {
  track(name: string, value?: number, attributes?: Record<string, string | number | boolean | null>): void;
  captureError(error: unknown, handled?: boolean): void;
  capturePageView(path?: string): void;
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  flush(unload?: boolean): void;
  getSessionId(): string;
  getVisitorId(): string;
  destroy(): void;
}

export function initTraceDock(options: BrowserTelemetryOptions): BrowserTelemetryClient {
  const resolvedEndpoint = options.endpoint ?? DEFAULT_BROWSER_ENDPOINT;
  const resolvedApiKey = options.key ?? options.apiKey;
  const resolvedService =
    options.service?.trim() ||
    (typeof location !== "undefined" && location.hostname ? location.hostname : "web-app");
  const maxBatch = options.maxBatchSize ?? 15;
  const intervalMs = options.flushIntervalMs ?? 5000;
  const queue: QueuedEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let currentPath = typeof location !== "undefined" ? location.pathname : "/";
  let pageEnteredAt = Date.now();
  let destroyed = false;

  const base = (): BaseQueuedEvent => ({
    v: 1,
    event_id: hexId(16),
    ts: Date.now(),
    service: resolvedService,
    session_id: getSessionId(),
    visitor_id: getVisitorId(),
    ...(options.env ? { env: options.env } : {}),
    ...(options.release ? { release: options.release } : {})
  });

  const flush = (unload = false) => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0) return;
    const events = queue.splice(0, 50);
    const body = JSON.stringify({
      v: 1,
      sent_at: Date.now(),
      sdk: `@tracedock-dev/browser@${TRACEDOCK_BROWSER_VERSION}`,
      events
    });
    sendPayload(resolvedEndpoint, resolvedApiKey, body, unload);
  };

  const enqueue = (event: QueuedEvent) => {
    if (destroyed) return;
    if (queue.length >= 200) queue.shift();
    queue.push(event);
    if (queue.length >= maxBatch) {
      flush(false);
    } else if (!timer) {
      timer = setTimeout(() => flush(false), intervalMs);
    }
  };

  const capturePageExit = (reason: string) => {
    const durationMs = Math.max(0, Date.now() - pageEnteredAt);
    enqueue({
      ...base(),
      type: "page",
      action: "exit",
      path: currentPath,
      duration_ms: durationMs,
      exit_reason: reason
    });
  };

  const capturePageView = (path?: string) => {
    const next = path ?? (typeof location !== "undefined" ? location.pathname : "/");
    enqueue({
      ...base(),
      type: "page",
      action: "view",
      path: next,
      ...(typeof document !== "undefined" && document.referrer ? { referrer: document.referrer.slice(0, 500) } : {})
    });
    currentPath = next;
    pageEnteredAt = Date.now();
  };

  const captureError = (error: unknown, handled = true) => {
    const err = error instanceof Error ? error : new Error(String(error));
    const name = err.name || "Error";
    const message = err.message.slice(0, 2000);
    const stack = err.stack?.slice(0, 8000);
    enqueue({
      ...base(),
      type: "error",
      error_name: name,
      message,
      fingerprint: quickFingerprint(name, message, stack),
      source: "browser",
      handled,
      ...(stack ? { stack } : {}),
      ...(typeof location !== "undefined" ? { url: location.href.slice(0, 500), route: location.pathname } : {})
    });
  };

  const track = (
    name: string,
    value?: number,
    attributes?: Record<string, string | number | boolean | null>
  ) => {
    enqueue({
      ...base(),
      type: "custom",
      name: name.slice(0, 128),
      ...(value !== undefined ? { value } : {}),
      ...(attributes ? { attributes } : {})
    });
  };

  const tracedFetch: typeof fetch = (input, init) => {
    const traceId = hexId(16);
    const spanId = hexId(8);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (!headers.has("traceparent")) headers.set("traceparent", `00-${traceId}-${spanId}-01`);
    if (!headers.has("x-trace-id")) headers.set("x-trace-id", traceId);
    if (!headers.has("x-session-id")) headers.set("x-session-id", getSessionId());
    if (!headers.has("x-visitor-id")) headers.set("x-visitor-id", getVisitorId());
    return fetch(input, { ...init, headers });
  };

  const cleanups: Array<() => void> = [];

  if ((options.autoTrack ?? true) && typeof window !== "undefined") {
    capturePageView();

    const onError = (ev: ErrorEvent) => captureError(ev.error ?? ev.message, false);
    const onRejection = (ev: PromiseRejectionEvent) => captureError(ev.reason, false);
    const onPageHide = () => {
      capturePageExit("pagehide");
      flush(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        capturePageExit("hidden");
        flush(true);
      }
    };

    const origPush = history.pushState.bind(history);
    const onRouteChange = () => {
      const next = location.pathname;
      if (next !== currentPath) {
        capturePageExit("navigation");
        capturePageView(next);
      }
    };
    history.pushState = (...args) => {
      origPush(...args);
      onRouteChange();
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("popstate", onRouteChange);
    document.addEventListener("visibilitychange", onVisibility);

    const stopVitals = observeWebVitals(
      (metric, value) => {
        enqueue({
          ...base(),
          type: "vital",
          metric,
          value,
          rating: rateVital(metric, value),
          path: currentPath
        });
      },
      () => flush(false)
    );

    cleanups.push(() => {
      history.pushState = origPush;
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("popstate", onRouteChange);
      document.removeEventListener("visibilitychange", onVisibility);
      stopVitals();
    });
  }

  return {
    track,
    captureError,
    capturePageView,
    fetch: tracedFetch,
    flush,
    getSessionId: () => getSessionId(),
    getVisitorId: () => getVisitorId(),
    destroy() {
      if (destroyed) return;
      flush(true);
      destroyed = true;
      for (const fn of cleanups) fn();
    }
  };
}
