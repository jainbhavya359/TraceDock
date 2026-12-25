/**
 * @tracedock/browser — Lightweight client telemetry SDK.
 *
 * Architecture rule:
 * Zero runtime dependencies and strict `<5KB` gzipped bundle budget. Captures
 * page views, route exits, Core Web Vitals, unhandled JS errors, and flushes
 * safely via `navigator.sendBeacon` with `fetch(keepalive)` fallback.
 *
 * Full implementation lands in Phase 5.
 */
export const TRACEDOCK_BROWSER_VERSION = "0.1.0";
