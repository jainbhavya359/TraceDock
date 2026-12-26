import { afterEach, describe, expect, it } from "vitest";
import {
  TRACEDOCK_PROTOCOL_VERSION,
  type ErrorEvent,
  type PageEvent,
  type SpanEvent,
  type VitalEvent
} from "@tracedock-dev/core";
import { SqliteTelemetryStore } from "./sqlite";
import { MS_PER_DAY } from "./stats";

const BASE_DAY = 20_000 * MS_PER_DAY;

describe("SqliteTelemetryStore", () => {
  let store: SqliteTelemetryStore;

  afterEach(() => {
    store?.close();
  });

  it("inserts idempotently, links waterfall spans, and attributes top slow span", async () => {
    store = new SqliteTelemetryStore(":memory:");

    const traceId = "11111111111111111111111111111111";
    const root: SpanEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: "e1".padStart(32, "0"),
      type: "span",
      ts: BASE_DAY + 1000,
      service: "web-api",
      trace_id: traceId,
      span_id: "0000000000000001",
      name: "GET /api/orders",
      kind: "http",
      start_ms: BASE_DAY + 1000,
      duration_ms: 400,
      status: "ok",
      http_method: "GET",
      route: "/api/orders",
      http_status: 200,
      visitor_id: "v1",
      session_id: "s1"
    };
    const dbSpan: SpanEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: "e2".padStart(32, "0"),
      type: "span",
      ts: BASE_DAY + 1020,
      service: "web-api",
      trace_id: traceId,
      span_id: "0000000000000002",
      parent_span_id: "0000000000000001",
      name: "db.aggregate orders",
      kind: "db",
      start_ms: BASE_DAY + 1020,
      duration_ms: 320,
      status: "ok",
      db_system: "mongodb",
      db_collection: "orders",
      db_operation: "aggregate",
      visitor_id: "v1",
      session_id: "s1"
    };

    expect(await store.insertEvents([root, dbSpan])).toBe(2);
    // Duplicate retry must be ignored without doubling counts.
    expect(await store.insertEvents([root, dbSpan])).toBe(0);

    const routes = await store.getRouteMetrics({ fromMs: BASE_DAY, toMs: BASE_DAY + 5000 });
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      method: "GET",
      route: "/api/orders",
      count: 1,
      p50Ms: 400,
      topSlowSpan: {
        name: "db.aggregate orders",
        kind: "db",
        avgDurationMs: 320,
        sharePercent: 80
      }
    });

    const waterfall = await store.getTrace(traceId);
    expect(waterfall?.spans).toHaveLength(2);
    expect(waterfall?.spans[1]?.offsetMs).toBe(20);
    expect(waterfall?.spans[1]?.parentSpanId).toBe("0000000000000001");
  });

  it("groups errors accurately with distinct users, trends, and TTL pruning", async () => {
    store = new SqliteTelemetryStore(":memory:");

    const makeErr = (id: string, dayOffset: number, userId: string): ErrorEvent => ({
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: id.padStart(32, "0"),
      type: "error",
      ts: BASE_DAY + dayOffset * MS_PER_DAY + 1000,
      service: "web-api",
      error_name: "MongoError",
      message: "Timeout waiting for lock",
      fingerprint: "abcdef0123456789",
      source: "server",
      route: "/api/checkout",
      user_id: userId,
      session_id: `sess_${userId}_${dayOffset}`,
      handled: false
    });

    await store.insertEvents([
      makeErr("a1", 0, "u1"),
      makeErr("a2", 0, "u1"),
      makeErr("a3", 1, "u2")
    ]);

    const groups = await store.getErrorGroups({
      fromMs: BASE_DAY,
      toMs: BASE_DAY + 2 * MS_PER_DAY
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      fingerprint: "abcdef0123456789",
      count: 3,
      affectedUsers: 2,
      affectedSessions: 2
    });

    const detail = await store.getErrorGroupDetail("abcdef0123456789", {
      fromMs: BASE_DAY,
      toMs: BASE_DAY + 2 * MS_PER_DAY
    });
    expect(detail?.trend).toHaveLength(2);

    // Prune day 0 only -> 1 occurrence remains, group preserved.
    const prunePartial = await store.pruneOlderThan(BASE_DAY + MS_PER_DAY);
    expect(prunePartial.deletedErrorOccurrences).toBe(2);
    expect(prunePartial.deletedErrorGroups).toBe(0);

    // Prune everything -> orphaned group cleaned up.
    const pruneAll = await store.pruneOlderThan(BASE_DAY + 5 * MS_PER_DAY);
    expect(pruneAll.deletedErrorOccurrences).toBe(1);
    expect(pruneAll.deletedErrorGroups).toBe(1);
  });

  it("computes page bounce rate, Web Vitals p75, and cohort retention", async () => {
    store = new SqliteTelemetryStore(":memory:");

    const events: Array<PageEvent | VitalEvent> = [
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "p1".padStart(32, "0"),
        type: "page",
        ts: BASE_DAY + 1000,
        service: "web",
        action: "view",
        path: "/pricing",
        session_id: "s_bounce",
        visitor_id: "v1"
      },
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "p2".padStart(32, "0"),
        type: "page",
        ts: BASE_DAY + 6000,
        service: "web",
        action: "exit",
        path: "/pricing",
        duration_ms: 5000,
        session_id: "s_bounce",
        visitor_id: "v1"
      },
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "p3".padStart(32, "0"),
        type: "page",
        ts: BASE_DAY + MS_PER_DAY + 1000,
        service: "web",
        action: "view",
        path: "/pricing",
        session_id: "s_multi",
        visitor_id: "v1"
      },
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "p4".padStart(32, "0"),
        type: "page",
        ts: BASE_DAY + MS_PER_DAY + 2000,
        service: "web",
        action: "view",
        path: "/docs",
        session_id: "s_multi",
        visitor_id: "v1"
      },
      {
        v: TRACEDOCK_PROTOCOL_VERSION,
        event_id: "v1".padStart(32, "0"),
        type: "vital",
        ts: BASE_DAY + 1200,
        service: "web",
        metric: "LCP",
        value: 2100,
        rating: "good",
        path: "/pricing",
        session_id: "s_bounce",
        visitor_id: "v1"
      }
    ];

    await store.insertEvents(events);

    const pages = await store.getPageMetrics({ fromMs: BASE_DAY, toMs: BASE_DAY + 2 * MS_PER_DAY });
    const pricing = pages.find((p) => p.path === "/pricing");
    expect(pricing).toMatchObject({
      views: 2,
      exits: 1,
      bounceRate: 50,
      avgDurationMs: 5000,
      lcpP75: 2100
    });

    const overview = await store.getOverview({ fromMs: BASE_DAY, toMs: BASE_DAY + MS_PER_DAY });
    expect(overview.d1RetentionRate).toBe(100);
    expect(overview.d1CohortSize).toBe(1);
  });
});
