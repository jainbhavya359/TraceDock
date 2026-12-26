/**
 * TraceDock — Deterministic 30-day seed script.
 *
 * Populates the local SQLite database (`apps/dashboard/data/tracedock.db` by
 * default, or `TRACEDOCK_DB_PATH`) with realistic:
 * - 2 services (`ledger-api` and `storefront-web`)
 * - 180 visitors across 30 UTC daily cohorts
 * - Multi-span request waterfalls (fast lookup, slow DB aggregate, 14-query N+1 staircase, failing checkout)
 * - 4 grouped error fingerprints (3 server + 1 browser) with PII scrubbed via `redactEvent`
 * - Page views, exits, bounce rates, and Core Web Vitals (LCP, INP, CLS, TTFB)
 * - Realistic causal retention correlation: slow/error-exposed visitors return much less often!
 */
import path from "node:path";
import {
  TRACEDOCK_PROTOCOL_VERSION,
  computeErrorFingerprint,
  generateEventId,
  generateSpanId,
  generateTraceId,
  rateWebVital,
  redactEvent,
  type ErrorEvent,
  type PageEvent,
  type SpanEvent,
  type TelemetryEvent,
  type VitalEvent
} from "@tracedock-dev/core";
import { MS_PER_DAY } from "../apps/dashboard/src/lib/storage/stats";
import { SqliteTelemetryStore } from "../apps/dashboard/src/lib/storage/sqlite";

// Mulberry32 deterministic PRNG so seeded data is reproducible every run.
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = createRng(42);
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;
const randBetween = (min: number, max: number) => min + rng() * (max - min);
const randInt = (min: number, max: number) => Math.floor(randBetween(min, max + 1));

const PAGES = [
  { path: "/", lcp: [1100, 2100], inp: [50, 140], cls: [0.01, 0.08], time: [8000, 35000] },
  { path: "/pricing", lcp: [1400, 2800], inp: [70, 190], cls: [0.02, 0.14], time: [12000, 65000] },
  { path: "/dashboard", lcp: [1800, 3600], inp: [90, 260], cls: [0.03, 0.18], time: [25000, 140000] },
  { path: "/reports", lcp: [2600, 4900], inp: [150, 420], cls: [0.06, 0.28], time: [18000, 95000] },
  { path: "/checkout", lcp: [1700, 3400], inp: [110, 310], cls: [0.02, 0.12], time: [20000, 80000] },
  { path: "/docs", lcp: [900, 1700], inp: [40, 110], cls: [0.01, 0.05], time: [30000, 180000] }
] as const;

const ERROR_TEMPLATES = [
  {
    name: "StripeTimeoutError",
    source: "server" as const,
    route: "/api/checkout",
    service: "ledger-api",
    stack:
      "StripeTimeoutError: Upstream gateway timed out\n    at chargeCard (/srv/app/src/services/billing.ts:84:13)\n    at POST (/srv/app/src/app/api/checkout/route.ts:31:20)",
    makeMsg: (i: number) =>
      `Charge timeout after 3000ms for customer_${i}@acme.example order #${40000 + i}`
  },
  {
    name: "MongoNetworkError",
    source: "server" as const,
    route: "/api/reports/export",
    service: "ledger-api",
    stack:
      "MongoNetworkError: Cursor expired\n    at exportLedger (/srv/app/src/services/reports.ts:52:9)\n    at POST (/srv/app/src/app/api/reports/export/route.ts:19:14)",
    makeMsg: (i: number) => `Cursor id ${100000 + i} not found during aggregation`
  },
  {
    name: "ValidationError",
    source: "server" as const,
    route: "/api/orders",
    service: "ledger-api",
    stack:
      "ValidationError: Invalid payload\n    at validateOrder (/srv/app/src/lib/orders.ts:27:11)\n    at POST (/srv/app/src/app/api/orders/route.ts:14:9)",
    makeMsg: (i: number) => `Missing currency field on invoice ${88000 + i}`
  },
  {
    name: "TypeError",
    source: "browser" as const,
    route: "/dashboard",
    service: "storefront-web",
    stack:
      "TypeError: Cannot read properties of undefined (reading 'totals')\n    at SummaryCard (/app/src/components/SummaryCard.tsx:41:18)\n    at renderWithHooks (/app/node_modules/react-dom/cjs/react-dom.development.js:12:4)",
    makeMsg: () => "Cannot read properties of undefined (reading 'totals')"
  }
];

function generateSessionTraffic(
  visitorId: string,
  sessionId: string,
  dayTs: number,
  experience: "fast" | "moderate" | "slow" | "error",
  events: TelemetryEvent[],
  seq: { n: number }
) {
  const numPages = experience === "fast" ? randInt(2, 4) : randInt(1, 3);
  const baseTs = dayTs + randInt(1, 20) * 3_600_000 + randInt(0, 3500) * 1000;

  for (let p = 0; p < numPages; p++) {
    const page = pick(PAGES);
    const pageTs = baseTs + p * randInt(15_000, 90_000);
    const pageView: PageEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: generateEventId(),
      type: "page",
      ts: pageTs,
      service: "storefront-web",
      action: "view",
      path: page.path,
      session_id: sessionId,
      visitor_id: visitorId,
      referrer: p === 0 ? "https://google.com" : undefined
    };
    events.push(pageView);

    const exitEvent: PageEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: generateEventId(),
      type: "page",
      ts: pageTs + Math.round(randBetween(page.time[0], page.time[1])),
      service: "storefront-web",
      action: "exit",
      path: page.path,
      duration_ms: Math.round(randBetween(page.time[0], page.time[1])),
      exit_reason: p === numPages - 1 ? "pagehide" : "navigation",
      session_id: sessionId,
      visitor_id: visitorId
    };
    events.push(exitEvent);

    // Web Vitals
    const factor = experience === "slow" || experience === "error" ? 1.45 : experience === "moderate" ? 1.1 : 0.85;
    const lcp = Math.round(randBetween(page.lcp[0], page.lcp[1]) * factor);
    const inp = Math.round(randBetween(page.inp[0], page.inp[1]) * factor);
    const cls = Math.round(randBetween(page.cls[0], page.cls[1]) * factor * 1000) / 1000;

    for (const [metric, value] of [
      ["LCP", lcp],
      ["INP", inp],
      ["CLS", cls]
    ] as const) {
      const vital: VitalEvent = {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "vital",
        ts: pageTs + 1200,
        service: "storefront-web",
        metric,
        value,
        rating: rateWebVital(metric, value),
        path: page.path,
        session_id: sessionId,
        visitor_id: visitorId
      };
      events.push(vital);
    }

    // Linked backend API trace
    const traceId = generateTraceId();
    const rootSpanId = generateSpanId();
    const apiTs = pageTs + 300;
    seq.n += 1;

    if (experience === "error" && rng() < 0.7) {
      const tpl = rng() < 0.65 ? ERROR_TEMPLATES[0]! : ERROR_TEMPLATES[1]!;
      const msg = tpl.makeMsg(seq.n);
      const fp = computeErrorFingerprint({
        errorName: tpl.name,
        message: msg,
        stack: tpl.stack,
        route: tpl.route
      });

      const isCheckout = tpl.route === "/api/checkout";
      const totalMs = Math.round(isCheckout ? randBetween(1100, 1950) : randBetween(1050, 2100));

      const root: SpanEvent = {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "span",
        ts: apiTs,
        service: "ledger-api",
        trace_id: traceId,
        span_id: rootSpanId,
        name: `POST ${tpl.route}`,
        kind: "http",
        start_ms: apiTs,
        duration_ms: totalMs,
        status: "error",
        http_method: "POST",
        route: tpl.route,
        http_status: isCheckout ? 502 : 500,
        error_message: msg,
        fingerprint: fp,
        session_id: sessionId,
        visitor_id: visitorId
      };

      const childDb: SpanEvent = {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "span",
        ts: apiTs + 25,
        service: "ledger-api",
        trace_id: traceId,
        span_id: generateSpanId(),
        parent_span_id: rootSpanId,
        name: isCheckout ? "db.findOne orders" : "db.aggregate ledger_entries",
        kind: "db",
        start_ms: apiTs + 25,
        duration_ms: Math.round(isCheckout ? randBetween(35, 90) : totalMs * 0.8),
        status: isCheckout ? "ok" : "error",
        db_system: "mongodb",
        db_collection: isCheckout ? "orders" : "ledger_entries",
        db_operation: isCheckout ? "findOne" : "aggregate",
        session_id: sessionId,
        visitor_id: visitorId
      };

      events.push(root, childDb);

      if (isCheckout) {
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: generateEventId(),
          type: "span",
          ts: apiTs + 120,
          service: "ledger-api",
          trace_id: traceId,
          span_id: generateSpanId(),
          parent_span_id: rootSpanId,
          name: "fetch POST api.stripe.com/v1/charges",
          kind: "external",
          start_ms: apiTs + 120,
          duration_ms: totalMs - 160,
          status: "error",
          http_method: "POST",
          http_status: 504,
          external_host: "api.stripe.com",
          error_message: msg,
          fingerprint: fp,
          session_id: sessionId,
          visitor_id: visitorId
        });
      }

      const errEvent: ErrorEvent = {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "error",
        ts: apiTs + totalMs,
        service: tpl.service,
        error_name: tpl.name,
        message: msg,
        stack: tpl.stack,
        fingerprint: fp,
        source: tpl.source,
        route: tpl.route,
        http_status: isCheckout ? 502 : 500,
        handled: false,
        trace_id: traceId,
        span_id: rootSpanId,
        session_id: sessionId,
        visitor_id: visitorId,
        user_id: visitorId
      };
      events.push(errEvent);

      // Occasionally trigger the browser TypeError on /dashboard too
      if (rng() < 0.35) {
        const uiTpl = ERROR_TEMPLATES[3]!;
        const uiMsg = uiTpl.makeMsg(seq.n);
        events.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: generateEventId(),
          type: "error",
          ts: pageTs + 900,
          service: uiTpl.service,
          error_name: uiTpl.name,
          message: uiMsg,
          stack: uiTpl.stack,
          fingerprint: computeErrorFingerprint({
            errorName: uiTpl.name,
            message: uiMsg,
            stack: uiTpl.stack,
            route: "/dashboard"
          }),
          source: "browser",
          route: "/dashboard",
          url: "https://app.ledger.local/dashboard",
          handled: false,
          session_id: sessionId,
          visitor_id: visitorId,
          user_id: visitorId
        });
      }
      continue;
    }

    if (experience === "slow") {
      // Classic slow aggregation report route
      const totalMs = Math.round(randBetween(1050, 1850));
      const aggMs = Math.round(totalMs * randBetween(0.68, 0.82));
      events.push(
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: generateEventId(),
          type: "span",
          ts: apiTs,
          service: "ledger-api",
          trace_id: traceId,
          span_id: rootSpanId,
          name: "POST /api/reports/export",
          kind: "http",
          start_ms: apiTs,
          duration_ms: totalMs,
          status: "ok",
          http_method: "POST",
          route: "/api/reports/export",
          http_status: 200,
          session_id: sessionId,
          visitor_id: visitorId
        },
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: generateEventId(),
          type: "span",
          ts: apiTs + 20,
          service: "ledger-api",
          trace_id: traceId,
          span_id: generateSpanId(),
          parent_span_id: rootSpanId,
          name: "db.aggregate ledger_entries",
          kind: "db",
          start_ms: apiTs + 20,
          duration_ms: aggMs,
          status: "ok",
          db_system: "mongodb",
          db_collection: "ledger_entries",
          db_operation: "aggregate",
          session_id: sessionId,
          visitor_id: visitorId
        },
        {
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: generateEventId(),
          type: "span",
          ts: apiTs + 20 + aggMs + 10,
          service: "ledger-api",
          trace_id: traceId,
          span_id: generateSpanId(),
          parent_span_id: rootSpanId,
          name: "fetch PUT s3.amazonaws.com/exports",
          kind: "external",
          start_ms: apiTs + 20 + aggMs + 10,
          duration_ms: Math.max(40, totalMs - aggMs - 60),
          status: "ok",
          http_method: "PUT",
          http_status: 200,
          external_host: "s3.amazonaws.com",
          session_id: sessionId,
          visitor_id: visitorId
        }
      );
      continue;
    }

    if (experience === "moderate" && rng() < 0.55) {
      // Classic N+1 staircase on GET /api/customers!
      const n = randInt(10, 14);
      let cursor = apiTs + 18;
      const children: SpanEvent[] = [];
      for (let q = 0; q < n; q++) {
        const dur = Math.round(randBetween(18, 32));
        children.push({
          v: TRACEDOCK_PROTOCOL_VERSION,
          event_id: generateEventId(),
          type: "span",
          ts: cursor,
          service: "ledger-api",
          trace_id: traceId,
          span_id: generateSpanId(),
          parent_span_id: rootSpanId,
          name: "db.findOne subscriptions",
          kind: "db",
          start_ms: cursor,
          duration_ms: dur,
          status: "ok",
          db_system: "mongodb",
          db_collection: "subscriptions",
          db_operation: "findOne",
          session_id: sessionId,
          visitor_id: visitorId
        });
        cursor += dur + 3;
      }
      const totalMs = Math.round(cursor - apiTs + randBetween(10, 25));
      events.push({
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "span",
        ts: apiTs,
        service: "ledger-api",
        trace_id: traceId,
        span_id: rootSpanId,
        name: "GET /api/customers",
        kind: "http",
        start_ms: apiTs,
        duration_ms: totalMs,
        status: "ok",
        http_method: "GET",
        route: "/api/customers",
        http_status: 200,
        session_id: sessionId,
        visitor_id: visitorId
      });
      events.push(...children);
      continue;
    }

    // Fast healthy GET /api/orders
    const totalMs = Math.round(randBetween(55, 165));
    const dbMs = Math.round(randBetween(14, 52));
    events.push(
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "span",
        ts: apiTs,
        service: "ledger-api",
        trace_id: traceId,
        span_id: rootSpanId,
        name: "GET /api/orders",
        kind: "http",
        start_ms: apiTs,
        duration_ms: totalMs,
        status: "ok",
        http_method: "GET",
        route: "/api/orders",
        http_status: 200,
        session_id: sessionId,
        visitor_id: visitorId
      },
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "span",
        ts: apiTs + 12,
        service: "ledger-api",
        trace_id: traceId,
        span_id: generateSpanId(),
        parent_span_id: rootSpanId,
        name: "db.find orders",
        kind: "db",
        start_ms: apiTs + 12,
        duration_ms: dbMs,
        status: "ok",
        db_system: "mongodb",
        db_collection: "orders",
        db_operation: "find",
        session_id: sessionId,
        visitor_id: visitorId
      }
    );

    // Occasional 400 validation error on orders
    if (rng() < 0.04) {
      const tpl = ERROR_TEMPLATES[2]!;
      const msg = tpl.makeMsg(seq.n);
      events.push({
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: generateEventId(),
        type: "error",
        ts: apiTs + totalMs,
        service: "ledger-api",
        error_name: tpl.name,
        message: msg,
        stack: tpl.stack,
        fingerprint: computeErrorFingerprint({
          errorName: tpl.name,
          message: msg,
          stack: tpl.stack,
          route: tpl.route
        }),
        source: "server",
        route: tpl.route,
        http_status: 400,
        handled: true,
        trace_id: traceId,
        span_id: rootSpanId,
        session_id: sessionId,
        visitor_id: visitorId
      });
    }
  }
}

function main() {
  const dbPath = process.env.TRACEDOCK_DB_PATH
    ? path.resolve(process.env.TRACEDOCK_DB_PATH)
    : path.resolve(process.cwd(), "apps", "dashboard", "data", "tracedock.db");

  const store = new SqliteTelemetryStore(dbPath);
  const nowDay = Math.floor(Date.now() / MS_PER_DAY);
  const startDay = nowDay - 29;

  const events: TelemetryEvent[] = [];
  const seq = { n: 0 };

  let visitorCounter = 0;
  for (let day = startDay; day <= nowDay; day++) {
    const newVisitors = randInt(5, 8);
    for (let v = 0; v < newVisitors; v++) {
      visitorCounter += 1;
      const visitorId = `vis_${String(visitorCounter).padStart(4, "0")}`;

      // Assign day-0 experience bucket
      const roll = rng();
      const experience =
        roll < 0.42 ? "fast" : roll < 0.68 ? "moderate" : roll < 0.85 ? "slow" : "error";

      generateSessionTraffic(
        visitorId,
        `sess_${visitorId}_d0`,
        day * MS_PER_DAY,
        experience,
        events,
        seq
      );

      // Realistic causal retention curve: slow & error experiences drop off sharply!
      const returnBase =
        experience === "fast"
          ? 0.68
          : experience === "moderate"
            ? 0.48
            : experience === "slow"
              ? 0.28
              : 0.14;

      for (const offset of [1, 2, 3, 7, 14, 21]) {
        const retDay = day + offset;
        if (retDay > nowDay) break;
        const decay = offset === 1 ? 1 : offset <= 3 ? 0.82 : offset === 7 ? 0.68 : 0.5;
        if (rng() < returnBase * decay) {
          generateSessionTraffic(
            visitorId,
            `sess_${visitorId}_d${offset}`,
            retDay * MS_PER_DAY,
            rng() < 0.7 ? "fast" : "moderate",
            events,
            seq
          );
        }
      }
    }
  }

  // Pass every seeded event through the real @tracedock-dev/core redaction engine
  // so sample payloads in Error Explorer demonstrate automatic PII scrubbing.
  const sanitized = events.map((e) => redactEvent(e));
  const inserted = store.insertEvents(sanitized);

  const overview = store.getOverview({
    fromMs: startDay * MS_PER_DAY,
    toMs: (nowDay + 1) * MS_PER_DAY
  });

  console.log(`Seeded ${inserted} events into ${dbPath}`);
  console.log(
    `Overview (30d): ${overview.totalRequests} requests | ${overview.errorRate}% error rate | p95 ${overview.p95LatencyMs}ms | ${overview.uniqueVisitors} visitors | D1 ${overview.d1RetentionRate ?? "—"}% | D7 ${overview.d7RetentionRate ?? "—"}%`
  );
  store.close();
}

main();
