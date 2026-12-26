/**
 * @tracedock-dev/core — Head-based + signal-preserving sampler.
 *
 * Why sample deterministically by `trace_id`:
 * Random per-span sampling shreds request waterfalls (keeping 1 DB query while
 * dropping the parent HTTP span). Hashing `trace_id` ensures every span in a
 * trace makes the exact same keep/drop decision.
 *
 * Why always keep errors & slow spans:
 * Under 10% sampling, naive head-based sampling throws away 90% of outages and
 * latency spikes. Always keeping errors and spans over `slowSpanThresholdMs`
 * guarantees rare production bugs stay visible while healthy traffic shrinks.
 */
import type { TelemetryEvent } from "./schema";

export interface SamplerConfig {
  /** Fraction of healthy traces to keep in [0, 1]. Default: 1 (keep all). */
  sampleRate?: number;
  /** Always keep spans whose duration meets or exceeds this threshold (ms). Default: 500. */
  slowSpanThresholdMs?: number;
  /** Always keep all events matching these route prefixes (e.g., `/api/checkout`). */
  alwaysKeepRoutes?: string[];
  /** Drop noisy health/static route prefixes (e.g., `/api/health`, `/_next`). */
  ignoreRoutes?: string[];
  /** Always keep error events & error spans (default: true). */
  alwaysKeepErrors?: boolean;
}

const DEFAULT_IGNORE_ROUTES = ["/_next/", "/favicon.ico"];

function hashToUnitInterval(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x100000000;
}

function getEventRoute(event: TelemetryEvent): string | undefined {
  switch (event.type) {
    case "span":
    case "error":
      return event.route;
    case "page":
    case "vital":
      return event.path;
    case "custom":
      return undefined;
  }
}

function matchesPrefix(route: string | undefined, prefixes: string[]): boolean {
  if (!route) return false;
  for (const prefix of prefixes) {
    if (route.startsWith(prefix)) return true;
  }
  return false;
}

/**
 * Evaluates whether a single `trace_id` belongs to the sampled head cohort.
 */
export function isTraceSampled(traceId: string, sampleRate: number): boolean {
  if (sampleRate >= 1) return true;
  if (sampleRate <= 0) return false;
  return hashToUnitInterval(traceId) < sampleRate;
}

/**
 * Decides whether a telemetry event should be enqueued.
 */
export function shouldSampleEvent(event: TelemetryEvent, config: SamplerConfig = {}): boolean {
  const sampleRate = config.sampleRate ?? 1;
  const slowThreshold = config.slowSpanThresholdMs ?? 500;
  const alwaysKeepErrors = config.alwaysKeepErrors ?? true;
  const ignoreRoutes = config.ignoreRoutes ?? DEFAULT_IGNORE_ROUTES;
  const alwaysKeepRoutes = config.alwaysKeepRoutes ?? [];

  const route = getEventRoute(event);

  // Explicit noise suppression (still keeps errors if `alwaysKeepErrors` is on).
  const isErrorEvent =
    event.type === "error" || (event.type === "span" && event.status === "error");

  if (alwaysKeepErrors && isErrorEvent) {
    return true;
  }

  if (matchesPrefix(route, ignoreRoutes)) {
    return false;
  }

  if (matchesPrefix(route, alwaysKeepRoutes)) {
    return true;
  }

  // Tail-friendly preservation: never drop slow bottlenecks.
  if (event.type === "span" && event.duration_ms >= slowThreshold) {
    return true;
  }

  if (sampleRate >= 1) return true;
  if (sampleRate <= 0) return false;

  const samplingKey = event.trace_id ?? event.session_id ?? event.event_id;
  return isTraceSampled(samplingKey, sampleRate);
}
