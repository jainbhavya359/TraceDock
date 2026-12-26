/**
 * @tracedock-dev/dashboard — Generates realistic sample telemetry scoped strictly
 * to one sandbox project so new users can explore TraceDock in a single click.
 */
import { randomUUID } from "node:crypto";
import { TRACEDOCK_PROTOCOL_VERSION, type TelemetryEvent } from "@tracedock-dev/core";
import { MS_PER_DAY } from "./storage/stats";

function id32(): string {
  return randomUUID().replace(/-/g, "");
}

function id16(): string {
  return id32().slice(0, 16);
}

export function buildSampleProjectEvents(nowMs = Date.now()): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  const visitors = Array.from({ length: 24 }, (_, i) => `sample_vis_${i + 1}`);
  const dayCount = 10;

  // Deterministic pseudo-random helper so sample data always looks balanced.
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let d = dayCount - 1; d >= 0; d--) {
    const dayBase = nowMs - d * MS_PER_DAY;
    const activeVisitors = visitors.filter((_, idx) => {
      const cohortOffset = idx % dayCount;
      if (d > cohortOffset) return false;
      return d === cohortOffset || rand() < (idx < 14 ? 0.58 : 0.25);
    });

    for (const vid of activeVisitors) {
      const ts = dayBase - Math.floor(rand() * 4 * 3600_000);
      const sid = `sess_${vid}_${d}`;
      const isSlowExperience = rand() < 0.28;
      const isErrorVisit = rand() < 0.14;

      // Page view + Web Vitals
      const pagePath = rand() < 0.45 ? "/" : rand() < 0.75 ? "/products" : "/checkout";
      events.push({
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: id32(),
        type: "page",
        action: "view",
        path: pagePath,
        ts,
        service: "sample-storefront",
        session_id: sid,
        visitor_id: vid
      });

      events.push({
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: id32(),
        type: "vital",
        metric: "LCP",
        value: Math.round(isSlowExperience ? 2900 + rand() * 1400 : 1100 + rand() * 900),
        rating: isSlowExperience ? "needs-improvement" : "good",
        path: pagePath,
        ts: ts + 800,
        service: "sample-storefront",
        session_id: sid,
        visitor_id: vid
      });

      events.push({
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: id32(),
        type: "vital",
        metric: "INP",
        value: Math.round(isSlowExperience ? 240 + rand() * 210 : 75 + rand() * 85),
        rating: isSlowExperience ? "needs-improvement" : "good",
        path: pagePath,
        ts: ts + 1200,
        service: "sample-storefront",
        session_id: sid,
        visitor_id: vid
      });

      events.push({
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: id32(),
        type: "vital",
        metric: "CLS",
        value: Math.round((isSlowExperience ? 0.14 + rand() * 0.1 : 0.02 + rand() * 0.05) * 1000) / 1000,
        rating: isSlowExperience ? "needs-improvement" : "good",
        path: pagePath,
        ts: ts + 1400,
        service: "sample-storefront",
        session_id: sid,
        visitor_id: vid
      });

      // API trace: mix of fast orders, N+1 customers, and slow checkout
      const traceId = id32();
      const rootSpanId = id16();
      const routeChoice = isErrorVisit
        ? "checkout"
        : isSlowExperience
          ? "customers"
          : "orders";

      if (routeChoice === "orders") {
        const dbMs = Math.round(28 + rand() * 35);
        const totalMs = dbMs + Math.round(18 + rand() * 20);
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: id32(),
          type: "span",
          ts,
          service: "sample-storefront",
          trace_id: traceId,
          span_id: rootSpanId,
          session_id: sid,
          visitor_id: vid,
          name: "GET /api/orders",
          kind: "http",
          http_method: "GET",
          route: "/api/orders",
          http_status: 200,
          start_ms: ts,
          duration_ms: totalMs,
          status: "ok"
        });
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: id32(),
          type: "span",
          ts: ts + 5,
          service: "sample-storefront",
          trace_id: traceId,
          span_id: id16(),
          parent_span_id: rootSpanId,
          session_id: sid,
          visitor_id: vid,
          name: "db.find orders",
          kind: "db",
          db_system: "mongodb",
          db_collection: "orders",
          db_operation: "find",
          start_ms: ts + 5,
          duration_ms: dbMs,
          status: "ok"
        });
      } else if (routeChoice === "customers") {
        // N+1 query burst (6 repeated queries per request)
        const queryCount = 6;
        let offset = 8;
        for (let q = 0; q < queryCount; q++) {
          const qMs = Math.round(32 + rand() * 28);
          events.push({
            v: TRACEDOCK_PROTOCOL_VERSION,
            event_id: id32(),
            type: "span",
            ts: ts + offset,
            service: "sample-storefront",
            trace_id: traceId,
            span_id: id16(),
            parent_span_id: rootSpanId,
            session_id: sid,
            visitor_id: vid,
            name: "db.findOne subscriptions",
            kind: "db",
            db_system: "mongodb",
            db_collection: "subscriptions",
            db_operation: "findOne",
            start_ms: ts + offset,
            duration_ms: qMs,
            status: "ok"
          });
          offset += qMs + 4;
        }
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: id32(),
          type: "span",
          ts,
          service: "sample-storefront",
          trace_id: traceId,
          span_id: rootSpanId,
          session_id: sid,
          visitor_id: vid,
          name: "GET /api/customers",
          kind: "http",
          http_method: "GET",
          route: "/api/customers",
          http_status: 200,
          start_ms: ts,
          duration_ms: offset + 15,
          status: "ok"
        });
      } else {
        // Failing checkout with external Stripe timeout
        const extMs = Math.round(980 + rand() * 480);
        const fp = "sample_stripe_timeout_01";
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: id32(),
          type: "span",
          ts: ts + 10,
          service: "sample-storefront",
          trace_id: traceId,
          span_id: id16(),
          parent_span_id: rootSpanId,
          session_id: sid,
          visitor_id: vid,
          name: "fetch POST api.stripe.com/v1/charges",
          kind: "external",
          http_method: "POST",
          external_host: "api.stripe.com",
          http_status: 504,
          start_ms: ts + 10,
          duration_ms: extMs,
          status: "error",
          error_message: "Gateway timeout contacting Stripe charges API",
          fingerprint: fp
        });
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: id32(),
          type: "span",
          ts,
          service: "sample-storefront",
          trace_id: traceId,
          span_id: rootSpanId,
          session_id: sid,
          visitor_id: vid,
          name: "POST /api/checkout",
          kind: "http",
          http_method: "POST",
          route: "/api/checkout",
          http_status: 502,
          start_ms: ts,
          duration_ms: extMs + 35,
          status: "error",
          fingerprint: fp
        });
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: id32(),
          type: "error",
          ts: ts + extMs + 15,
          service: "sample-storefront",
          trace_id: traceId,
          span_id: rootSpanId,
          session_id: sid,
          visitor_id: vid,
          user_id: vid,
          error_name: "StripeTimeoutError",
          message: "Gateway timeout contacting Stripe charges API",
          stack:
            "StripeTimeoutError: Gateway timeout contacting Stripe charges API\n    at chargeCard (src/lib/billing.ts:48:11)\n    at POST (src/app/api/checkout/route.ts:24:22)",
          fingerprint: fp,
          source: "server",
          route: "/api/checkout",
          http_status: 502,
          handled: false
        });
      }
    }
  }

  return events;
}
