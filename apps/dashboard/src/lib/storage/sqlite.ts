/**
 * @tracedock/dashboard — Local-first SQLite `TelemetryStore` adapter.
 *
 * Why Node 22 built-in `node:sqlite` (`DatabaseSync`):
 * - Zero native C++ build steps on Windows (no `node-gyp` failures).
 * - Zero Docker or cloud daemon required for local-first observability.
 * - Real relational tables + composite indexes solve the unindexed `Mixed`
 *   blob bottleneck while keeping our schema easy to inspect and migrate.
 *
 * Note: `node:sqlite` is currently flagged experimental in Node 22. Isolating
 * it behind `TelemetryStore` means swapping to `better-sqlite3`, PostgreSQL,
 * or ClickHouse later changes zero route handlers or UI code.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ErrorEvent,
  ErrorSource,
  SpanKind,
  SpanStatus,
  TelemetryEvent
} from "@tracedock/core";
import {
  MS_PER_DAY,
  aggregateCohortOffset,
  computeImpactCorrelation,
  computeRetentionCohorts,
  percentile,
  round2,
  utcDayIndex,
  utcDayKey,
  type VisitorDayObservation
} from "./stats.js";
import type {
  DailyTrendPoint,
  ErrorGroupDetail,
  ErrorGroupSummary,
  ErrorGroupsQuery,
  ImpactCorrelationBucket,
  OverviewMetrics,
  PageMetric,
  PruneResult,
  RecentTraceSummary,
  RecentTracesQuery,
  RetentionCohort,
  RouteMetric,
  SlowSpanContributor,
  TelemetryStore,
  TimeRangeQuery,
  TraceSpanNode,
  TraceWaterfall
} from "./types.js";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  ts INTEGER NOT NULL,
  service TEXT NOT NULL,
  env TEXT,
  release TEXT,
  trace_id TEXT,
  span_id TEXT,
  parent_span_id TEXT,
  session_id TEXT,
  visitor_id TEXT,
  user_id TEXT,
  route TEXT,
  path TEXT,
  http_method TEXT,
  http_status INTEGER,
  duration_ms REAL,
  status TEXT,
  fingerprint TEXT,
  action TEXT,
  metric TEXT,
  value REAL,
  rating TEXT,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_ts_service ON events (ts, service);
CREATE INDEX IF NOT EXISTS idx_events_type_ts ON events (type, ts);
CREATE INDEX IF NOT EXISTS idx_events_trace_id ON events (trace_id);
CREATE INDEX IF NOT EXISTS idx_events_visitor_ts ON events (visitor_id, ts);
CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events (session_id, ts);

CREATE TABLE IF NOT EXISTS spans (
  event_id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL,
  span_id TEXT NOT NULL,
  parent_span_id TEXT,
  service TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  start_ms REAL NOT NULL,
  duration_ms REAL NOT NULL,
  status TEXT NOT NULL,
  http_method TEXT,
  route TEXT,
  http_status INTEGER,
  db_system TEXT,
  db_collection TEXT,
  db_operation TEXT,
  external_host TEXT,
  error_message TEXT,
  fingerprint TEXT,
  ts INTEGER NOT NULL,
  visitor_id TEXT,
  session_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_spans_ts_service ON spans (ts, service);
CREATE INDEX IF NOT EXISTS idx_spans_trace_id ON spans (trace_id);
CREATE INDEX IF NOT EXISTS idx_spans_route_ts ON spans (route, ts);
CREATE INDEX IF NOT EXISTS idx_spans_kind_ts ON spans (kind, ts);

CREATE TABLE IF NOT EXISTS error_groups (
  fingerprint TEXT PRIMARY KEY,
  error_name TEXT NOT NULL,
  message TEXT NOT NULL,
  source TEXT NOT NULL,
  first_seen_ms INTEGER NOT NULL,
  last_seen_ms INTEGER NOT NULL,
  total_count INTEGER NOT NULL,
  sample_route TEXT,
  sample_trace_id TEXT,
  sample_event_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS error_occurrences (
  event_id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  ts INTEGER NOT NULL,
  service TEXT NOT NULL,
  source TEXT NOT NULL,
  route TEXT,
  user_id TEXT,
  session_id TEXT,
  visitor_id TEXT,
  trace_id TEXT,
  handled INTEGER NOT NULL,
  event_json TEXT NOT NULL,
  FOREIGN KEY (fingerprint) REFERENCES error_groups (fingerprint) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_err_occ_fp_ts ON error_occurrences (fingerprint, ts);
CREATE INDEX IF NOT EXISTS idx_err_occ_ts_service ON error_occurrences (ts, service);
CREATE INDEX IF NOT EXISTS idx_err_occ_visitor_ts ON error_occurrences (visitor_id, ts);
`;

function safeParseErrorEvent(json: string | null | undefined): ErrorEvent | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as ErrorEvent;
  } catch {
    return null;
  }
}

export class SqliteTelemetryStore implements TelemetryStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    // WAL lets dashboard reads run concurrently while ingestion batches write.
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    this.db.exec(SCHEMA_SQL);
  }

  insertEvents(events: TelemetryEvent[]): number {
    if (events.length === 0) return 0;

    const insertEventStmt = this.db.prepare(`
      INSERT OR IGNORE INTO events (
        event_id, type, ts, service, env, release,
        trace_id, span_id, parent_span_id, session_id, visitor_id, user_id,
        route, path, http_method, http_status, duration_ms, status,
        fingerprint, action, metric, value, rating, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertSpanStmt = this.db.prepare(`
      INSERT OR IGNORE INTO spans (
        event_id, trace_id, span_id, parent_span_id, service, name, kind,
        start_ms, duration_ms, status, http_method, route, http_status,
        db_system, db_collection, db_operation, external_host, error_message,
        fingerprint, ts, visitor_id, session_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const upsertGroupStmt = this.db.prepare(`
      INSERT INTO error_groups (
        fingerprint, error_name, message, source,
        first_seen_ms, last_seen_ms, total_count,
        sample_route, sample_trace_id, sample_event_json
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET
        first_seen_ms = MIN(first_seen_ms, excluded.first_seen_ms),
        last_seen_ms = MAX(last_seen_ms, excluded.last_seen_ms),
        sample_route = COALESCE(excluded.sample_route, sample_route),
        sample_trace_id = COALESCE(excluded.sample_trace_id, sample_trace_id),
        sample_event_json = CASE
          WHEN excluded.last_seen_ms >= last_seen_ms THEN excluded.sample_event_json
          ELSE sample_event_json
        END
    `);

    const insertOccStmt = this.db.prepare(`
      INSERT OR IGNORE INTO error_occurrences (
        event_id, fingerprint, ts, service, source, route,
        user_id, session_id, visitor_id, trace_id, handled, event_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const bumpGroupCountStmt = this.db.prepare(`
      UPDATE error_groups SET total_count = total_count + 1 WHERE fingerprint = ?
    `);

    let inserted = 0;
    this.db.exec("BEGIN");
    try {
      for (const e of events) {
        const json = JSON.stringify(e);
        const res = insertEventStmt.run(
          e.event_id,
          e.type,
          e.ts,
          e.service,
          e.env ?? null,
          e.release ?? null,
          e.trace_id ?? null,
          e.span_id ?? null,
          e.parent_span_id ?? null,
          e.session_id ?? null,
          e.visitor_id ?? null,
          e.user_id ?? null,
          e.type === "span" || e.type === "error" ? (e.route ?? null) : null,
          e.type === "page" || e.type === "vital" ? e.path : null,
          e.type === "span" ? (e.http_method ?? null) : null,
          e.type === "span" || e.type === "error" ? (e.http_status ?? null) : null,
          e.type === "span" || e.type === "page" ? (e.duration_ms ?? null) : null,
          e.type === "span" ? e.status : null,
          e.type === "span" || e.type === "error" ? (e.fingerprint ?? null) : null,
          e.type === "page" ? e.action : null,
          e.type === "vital" ? e.metric : null,
          e.type === "vital" || e.type === "custom" ? (e.value ?? null) : null,
          e.type === "vital" ? e.rating : null,
          json
        );

        // Idempotency: skip secondary tables if this event_id was already ingested.
        if (Number(res.changes) === 0) continue;
        inserted += 1;

        if (e.type === "span" && e.trace_id && e.span_id) {
          insertSpanStmt.run(
            e.event_id,
            e.trace_id,
            e.span_id,
            e.parent_span_id ?? null,
            e.service,
            e.name,
            e.kind,
            e.start_ms,
            e.duration_ms,
            e.status,
            e.http_method ?? null,
            e.route ?? null,
            e.http_status ?? null,
            e.db_system ?? null,
            e.db_collection ?? null,
            e.db_operation ?? null,
            e.external_host ?? null,
            e.error_message ?? null,
            e.fingerprint ?? null,
            e.ts,
            e.visitor_id ?? null,
            e.session_id ?? null
          );
        }

        if (e.type === "error") {
          upsertGroupStmt.run(
            e.fingerprint,
            e.error_name,
            e.message,
            e.source,
            e.ts,
            e.ts,
            e.route ?? null,
            e.trace_id ?? null,
            json
          );
          const occRes = insertOccStmt.run(
            e.event_id,
            e.fingerprint,
            e.ts,
            e.service,
            e.source,
            e.route ?? null,
            e.user_id ?? null,
            e.session_id ?? null,
            e.visitor_id ?? null,
            e.trace_id ?? null,
            e.handled ? 1 : 0,
            json
          );
          if (Number(occRes.changes) > 0) {
            bumpGroupCountStmt.run(e.fingerprint);
          }
        }
      }
      this.db.exec("COMMIT");
      return inserted;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getServices(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT service FROM events ORDER BY service ASC")
      .all() as Array<{ service: string }>;
    return rows.map((r) => r.service);
  }

  getOverview(query: TimeRangeQuery): OverviewMetrics {
    const serviceClause = query.service ? " AND service = ?" : "";
    const params = query.service
      ? [query.fromMs, query.toMs, query.service]
      : [query.fromMs, query.toMs];

    const httpRows = this.db
      .prepare(
        `SELECT duration_ms, status, http_status FROM spans
         WHERE kind = 'http' AND ts >= ? AND ts <= ?${serviceClause}`
      )
      .all(...params) as Array<{
      duration_ms: number;
      status: SpanStatus;
      http_status: number | null;
    }>;

    const durations = httpRows.map((r) => r.duration_ms);
    const totalRequests = httpRows.length;
    const errorCount = httpRows.filter(
      (r) => r.status === "error" || (r.http_status !== null && r.http_status >= 500)
    ).length;

    const activityRow = this.db
      .prepare(
        `SELECT
           COUNT(DISTINCT session_id) AS sessions,
           COUNT(DISTINCT visitor_id) AS visitors
         FROM events
         WHERE ts >= ? AND ts <= ?${serviceClause}`
      )
      .get(...params) as { sessions: number; visitors: number } | undefined;

    const cohorts = this.getRetentionCohorts(query, [0, 1, 7]);
    const d1 = aggregateCohortOffset(cohorts, 1);
    const d7 = aggregateCohortOffset(cohorts, 7);

    return {
      totalRequests,
      errorCount,
      errorRate: totalRequests > 0 ? round2((errorCount / totalRequests) * 100) : 0,
      p50LatencyMs: percentile(durations, 50),
      p95LatencyMs: percentile(durations, 95),
      p99LatencyMs: percentile(durations, 99),
      activeSessions: Number(activityRow?.sessions ?? 0),
      uniqueVisitors: Number(activityRow?.visitors ?? 0),
      d1RetentionRate: d1.rate,
      d1CohortSize: d1.cohortSize,
      d7RetentionRate: d7.rate,
      d7CohortSize: d7.cohortSize
    };
  }

  getRouteMetrics(query: TimeRangeQuery): RouteMetric[] {
    const serviceClause = query.service ? " AND service = ?" : "";
    const params = query.service
      ? [query.fromMs, query.toMs, query.service]
      : [query.fromMs, query.toMs];

    const httpRows = this.db
      .prepare(
        `SELECT trace_id, http_method, route, name, duration_ms, status, http_status
         FROM spans
         WHERE kind = 'http' AND ts >= ? AND ts <= ?${serviceClause}`
      )
      .all(...params) as Array<{
      trace_id: string;
      http_method: string | null;
      route: string | null;
      name: string;
      duration_ms: number;
      status: SpanStatus;
      http_status: number | null;
    }>;

    // Fetch non-HTTP child spans once so we can attribute the top slow contributor per route.
    const childRows = this.db
      .prepare(
        `SELECT trace_id, name, kind, duration_ms
         FROM spans
         WHERE kind != 'http' AND ts >= ? AND ts <= ?${serviceClause}`
      )
      .all(...params) as Array<{
      trace_id: string;
      name: string;
      kind: SpanKind;
      duration_ms: number;
    }>;

    const childrenByTrace = new Map<string, Array<{ name: string; kind: SpanKind; duration_ms: number }>>();
    for (const child of childRows) {
      const list = childrenByTrace.get(child.trace_id);
      if (list) list.push(child);
      else childrenByTrace.set(child.trace_id, [child]);
    }

    const grouped = new Map<
      string,
      {
        method: string;
        route: string;
        durations: number[];
        error4xx: number;
        error5xx: number;
        errorCount: number;
        childTotals: Map<string, { kind: SpanKind; totalMs: number; count: number }>;
      }
    >();

    for (const row of httpRows) {
      const method = (row.http_method ?? "GET").toUpperCase();
      const route = row.route ?? row.name;
      const key = `${method} ${route}`;
      let entry = grouped.get(key);
      if (!entry) {
        entry = {
          method,
          route,
          durations: [],
          error4xx: 0,
          error5xx: 0,
          errorCount: 0,
          childTotals: new Map()
        };
        grouped.set(key, entry);
      }

      entry.durations.push(row.duration_ms);
      if (row.http_status !== null && row.http_status >= 400 && row.http_status < 500) {
        entry.error4xx += 1;
      }
      const is5xx = row.http_status !== null && row.http_status >= 500;
      if (is5xx) entry.error5xx += 1;
      if (row.status === "error" || is5xx) entry.errorCount += 1;

      const children = childrenByTrace.get(row.trace_id);
      if (children) {
        for (const c of children) {
          const prev = entry.childTotals.get(c.name);
          if (prev) {
            prev.totalMs += c.duration_ms;
            prev.count += 1;
          } else {
            entry.childTotals.set(c.name, { kind: c.kind, totalMs: c.duration_ms, count: 1 });
          }
        }
      }
    }

    const metrics: RouteMetric[] = [];
    for (const entry of grouped.values()) {
      const count = entry.durations.length;
      const totalRouteMs = entry.durations.reduce((acc, v) => acc + v, 0);

      let topSlowSpan: SlowSpanContributor | null = null;
      let highestTotal = 0;
      for (const [name, stat] of entry.childTotals.entries()) {
        if (stat.totalMs > highestTotal) {
          highestTotal = stat.totalMs;
          topSlowSpan = {
            name,
            kind: stat.kind,
            avgDurationMs: round2(stat.totalMs / stat.count),
            sharePercent: totalRouteMs > 0 ? round2(Math.min(100, (stat.totalMs / totalRouteMs) * 100)) : 0
          };
        }
      }

      metrics.push({
        method: entry.method,
        route: entry.route,
        count,
        errorCount: entry.errorCount,
        error4xx: entry.error4xx,
        error5xx: entry.error5xx,
        errorRate: count > 0 ? round2((entry.errorCount / count) * 100) : 0,
        p50Ms: percentile(entry.durations, 50),
        p95Ms: percentile(entry.durations, 95),
        p99Ms: percentile(entry.durations, 99),
        topSlowSpan
      });
    }

    return metrics.sort((a, b) => b.p95Ms - a.p95Ms);
  }

  getRecentTraces(query: RecentTracesQuery): RecentTraceSummary[] {
    const clauses: string[] = ["ts >= ?", "ts <= ?"];
    const params: Array<string | number> = [query.fromMs, query.toMs];

    if (query.service) {
      clauses.push("service = ?");
      params.push(query.service);
    }
    if (query.route) {
      clauses.push("route = ?");
      params.push(query.route);
    }
    const limit = Math.max(1, Math.min(200, query.limit ?? 50));

    const rows = this.db
      .prepare(
        `SELECT
           trace_id,
           MAX(service) AS service,
           MAX(CASE WHEN kind = 'http' THEN http_method END) AS method,
           MAX(CASE WHEN kind = 'http' THEN route END) AS route,
           MAX(CASE WHEN status = 'error' OR http_status >= 500 THEN 1 ELSE 0 END) AS has_error,
           MAX(CASE WHEN kind = 'http' THEN http_status END) AS http_status,
           MAX(start_ms + duration_ms) - MIN(start_ms) AS total_duration_ms,
           COUNT(*) AS span_count,
           MIN(start_ms) AS started_at_ms
         FROM spans
         WHERE ${clauses.join(" AND ")}
         GROUP BY trace_id
         ${query.onlyErrors ? "HAVING has_error = 1" : ""}
         ORDER BY started_at_ms DESC
         LIMIT ?`
      )
      .all(...params, limit) as Array<{
      trace_id: string;
      service: string;
      method: string | null;
      route: string | null;
      has_error: number;
      http_status: number | null;
      total_duration_ms: number;
      span_count: number;
      started_at_ms: number;
    }>;

    return rows.map((r) => ({
      traceId: r.trace_id,
      service: r.service,
      method: r.method,
      route: r.route,
      status: r.has_error ? "error" : "ok",
      httpStatus: r.http_status,
      durationMs: round2(Math.max(0, r.total_duration_ms)),
      spanCount: Number(r.span_count),
      startedAtMs: r.started_at_ms
    }));
  }

  getTrace(traceId: string): TraceWaterfall | null {
    const rows = this.db
      .prepare(
        `SELECT
           event_id, trace_id, span_id, parent_span_id, service, name, kind,
           start_ms, duration_ms, status, http_method, route, http_status,
           db_system, db_collection, db_operation, external_host,
           error_message, fingerprint
         FROM spans
         WHERE trace_id = ?
         ORDER BY start_ms ASC, duration_ms DESC`
      )
      .all(traceId) as Array<{
      event_id: string;
      trace_id: string;
      span_id: string;
      parent_span_id: string | null;
      service: string;
      name: string;
      kind: SpanKind;
      start_ms: number;
      duration_ms: number;
      status: SpanStatus;
      http_method: string | null;
      route: string | null;
      http_status: number | null;
      db_system: string | null;
      db_collection: string | null;
      db_operation: string | null;
      external_host: string | null;
      error_message: string | null;
      fingerprint: string | null;
    }>;

    if (rows.length === 0) return null;

    const firstStart = Math.min(...rows.map((r) => r.start_ms));
    const lastEnd = Math.max(...rows.map((r) => r.start_ms + r.duration_ms));
    const hasError = rows.some((r) => r.status === "error");

    const spans: TraceSpanNode[] = rows.map((r) => ({
      eventId: r.event_id,
      spanId: r.span_id,
      parentSpanId: r.parent_span_id,
      name: r.name,
      kind: r.kind,
      startMs: r.start_ms,
      durationMs: round2(r.duration_ms),
      offsetMs: round2(Math.max(0, r.start_ms - firstStart)),
      status: r.status,
      httpMethod: r.http_method,
      route: r.route,
      httpStatus: r.http_status,
      dbSystem: r.db_system,
      dbCollection: r.db_collection,
      dbOperation: r.db_operation,
      externalHost: r.external_host,
      errorMessage: r.error_message,
      fingerprint: r.fingerprint
    }));

    return {
      traceId,
      service: rows[0]!.service,
      startedAtMs: firstStart,
      totalDurationMs: round2(Math.max(0, lastEnd - firstStart)),
      status: hasError ? "error" : "ok",
      spans
    };
  }

  getErrorGroups(query: ErrorGroupsQuery): ErrorGroupSummary[] {
    const clauses: string[] = ["o.ts >= ?", "o.ts <= ?"];
    const params: Array<string | number> = [query.fromMs, query.toMs];

    if (query.service) {
      clauses.push("o.service = ?");
      params.push(query.service);
    }
    if (query.source) {
      clauses.push("o.source = ?");
      params.push(query.source);
    }
    const limit = Math.max(1, Math.min(200, query.limit ?? 50));

    const rows = this.db
      .prepare(
        `SELECT
           g.fingerprint,
           g.error_name,
           g.message,
           g.source,
           COUNT(o.event_id) AS count,
           COUNT(DISTINCT COALESCE(o.user_id, o.visitor_id)) AS affected_users,
           COUNT(DISTINCT o.session_id) AS affected_sessions,
           MIN(o.ts) AS first_seen_ms,
           MAX(o.ts) AS last_seen_ms,
           g.sample_route,
           g.sample_trace_id,
           g.sample_event_json
         FROM error_occurrences o
         JOIN error_groups g ON g.fingerprint = o.fingerprint
         WHERE ${clauses.join(" AND ")}
         GROUP BY g.fingerprint
         ORDER BY count DESC, last_seen_ms DESC
         LIMIT ?`
      )
      .all(...params, limit) as Array<{
      fingerprint: string;
      error_name: string;
      message: string;
      source: ErrorSource;
      count: number;
      affected_users: number;
      affected_sessions: number;
      first_seen_ms: number;
      last_seen_ms: number;
      sample_route: string | null;
      sample_trace_id: string | null;
      sample_event_json: string;
    }>;

    return rows.map((r) => ({
      fingerprint: r.fingerprint,
      errorName: r.error_name,
      message: r.message,
      source: r.source,
      count: Number(r.count),
      affectedUsers: Number(r.affected_users),
      affectedSessions: Number(r.affected_sessions),
      firstSeenMs: Number(r.first_seen_ms),
      lastSeenMs: Number(r.last_seen_ms),
      sampleRoute: r.sample_route,
      sampleTraceId: r.sample_trace_id,
      sampleEvent: safeParseErrorEvent(r.sample_event_json)
    }));
  }

  getErrorGroupDetail(fingerprint: string, query: TimeRangeQuery): ErrorGroupDetail | null {
    const groupRow = this.db
      .prepare(
        `SELECT fingerprint, error_name, message, source, sample_route, sample_trace_id, sample_event_json
         FROM error_groups WHERE fingerprint = ?`
      )
      .get(fingerprint) as
      | {
          fingerprint: string;
          error_name: string;
          message: string;
          source: ErrorSource;
          sample_route: string | null;
          sample_trace_id: string | null;
          sample_event_json: string;
        }
      | undefined;

    if (!groupRow) return null;

    const serviceClause = query.service ? " AND service = ?" : "";
    const params = query.service
      ? [fingerprint, query.fromMs, query.toMs, query.service]
      : [fingerprint, query.fromMs, query.toMs];

    const occRows = this.db
      .prepare(
        `SELECT ts, user_id, visitor_id, session_id, event_json
         FROM error_occurrences
         WHERE fingerprint = ? AND ts >= ? AND ts <= ?${serviceClause}
         ORDER BY ts DESC`
      )
      .all(...params) as Array<{
      ts: number;
      user_id: string | null;
      visitor_id: string | null;
      session_id: string | null;
      event_json: string;
    }>;

    const users = new Set<string>();
    const sessions = new Set<string>();
    const trendMap = new Map<string, number>();

    for (const row of occRows) {
      const uid = row.user_id ?? row.visitor_id;
      if (uid) users.add(uid);
      if (row.session_id) sessions.add(row.session_id);
      const day = utcDayKey(row.ts);
      trendMap.set(day, (trendMap.get(day) ?? 0) + 1);
    }

    const trend: DailyTrendPoint[] = [...trendMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count }));

    const recentEvents = occRows
      .slice(0, 20)
      .map((r) => safeParseErrorEvent(r.event_json))
      .filter((e): e is ErrorEvent => e !== null);

    return {
      fingerprint: groupRow.fingerprint,
      errorName: groupRow.error_name,
      message: groupRow.message,
      source: groupRow.source,
      count: occRows.length,
      affectedUsers: users.size,
      affectedSessions: sessions.size,
      firstSeenMs: occRows.length > 0 ? occRows[occRows.length - 1]!.ts : 0,
      lastSeenMs: occRows.length > 0 ? occRows[0]!.ts : 0,
      sampleRoute: groupRow.sample_route,
      sampleTraceId: groupRow.sample_trace_id,
      sampleEvent: safeParseErrorEvent(groupRow.sample_event_json),
      trend,
      recentEvents
    };
  }

  getPageMetrics(query: TimeRangeQuery): PageMetric[] {
    const serviceClause = query.service ? " AND service = ?" : "";
    const params = query.service
      ? [query.fromMs, query.toMs, query.service]
      : [query.fromMs, query.toMs];

    const pageRows = this.db
      .prepare(
        `SELECT path, action, duration_ms, session_id
         FROM events
         WHERE type = 'page' AND ts >= ? AND ts <= ?${serviceClause}`
      )
      .all(...params) as Array<{
      path: string;
      action: string | null;
      duration_ms: number | null;
      session_id: string | null;
    }>;

    const vitalRows = this.db
      .prepare(
        `SELECT path, metric, value
         FROM events
         WHERE type = 'vital' AND ts >= ? AND ts <= ?${serviceClause}`
      )
      .all(...params) as Array<{
      path: string;
      metric: string | null;
      value: number | null;
    }>;

    // Count distinct page views per session so bounce rate tracks single-page sessions accurately.
    const viewsPerSession = new Map<string, number>();
    for (const r of pageRows) {
      if (r.action === "view" && r.session_id) {
        viewsPerSession.set(r.session_id, (viewsPerSession.get(r.session_id) ?? 0) + 1);
      }
    }

    const byPath = new Map<
      string,
      {
        views: number;
        exits: number;
        durations: number[];
        sessions: Set<string>;
        bouncedSessions: Set<string>;
        lcp: number[];
        inp: number[];
        cls: number[];
      }
    >();

    const getBucket = (p: string) => {
      let b = byPath.get(p);
      if (!b) {
        b = {
          views: 0,
          exits: 0,
          durations: [],
          sessions: new Set(),
          bouncedSessions: new Set(),
          lcp: [],
          inp: [],
          cls: []
        };
        byPath.set(p, b);
      }
      return b;
    };

    for (const r of pageRows) {
      const b = getBucket(r.path);
      if (r.action === "view") {
        b.views += 1;
        if (r.session_id) {
          b.sessions.add(r.session_id);
          if ((viewsPerSession.get(r.session_id) ?? 0) === 1) {
            b.bouncedSessions.add(r.session_id);
          }
        }
      } else if (r.action === "exit") {
        b.exits += 1;
      }
      if (r.duration_ms !== null && Number.isFinite(r.duration_ms)) {
        b.durations.push(r.duration_ms);
      }
    }

    for (const v of vitalRows) {
      if (v.value === null) continue;
      const b = getBucket(v.path);
      if (v.metric === "LCP") b.lcp.push(v.value);
      if (v.metric === "INP") b.inp.push(v.value);
      if (v.metric === "CLS") b.cls.push(v.value);
    }

    const out: PageMetric[] = [];
    for (const [pagePath, b] of byPath.entries()) {
      const avgDuration =
        b.durations.length > 0
          ? round2(b.durations.reduce((sum, x) => sum + x, 0) / b.durations.length)
          : 0;
      const bounceRate =
        b.sessions.size > 0 ? round2((b.bouncedSessions.size / b.sessions.size) * 100) : 0;

      out.push({
        path: pagePath,
        views: b.views,
        exits: b.exits,
        bounceRate,
        avgDurationMs: avgDuration,
        p95DurationMs: percentile(b.durations, 95),
        lcpP75: b.lcp.length > 0 ? percentile(b.lcp, 75) : null,
        inpP75: b.inp.length > 0 ? percentile(b.inp, 75) : null,
        clsP75: b.cls.length > 0 ? percentile(b.cls, 75) : null
      });
    }

    return out.sort((a, b) => b.views - a.views);
  }

  private loadVisitorDayActivity(service?: string): {
    firstDayByVisitor: Map<string, number>;
    activeDaysByVisitor: Map<string, Set<number>>;
  } {
    const clause = service ? " AND service = ?" : "";
    const params = service ? [service] : [];

    const rows = this.db
      .prepare(
        `SELECT DISTINCT visitor_id, CAST(ts / ${MS_PER_DAY} AS INTEGER) AS day_idx
         FROM events
         WHERE visitor_id IS NOT NULL${clause}`
      )
      .all(...params) as Array<{ visitor_id: string; day_idx: number }>;

    const firstDayByVisitor = new Map<string, number>();
    const activeDaysByVisitor = new Map<string, Set<number>>();

    for (const r of rows) {
      const day = Number(r.day_idx);
      const prevFirst = firstDayByVisitor.get(r.visitor_id);
      if (prevFirst === undefined || day < prevFirst) {
        firstDayByVisitor.set(r.visitor_id, day);
      }
      const set = activeDaysByVisitor.get(r.visitor_id);
      if (set) set.add(day);
      else activeDaysByVisitor.set(r.visitor_id, new Set([day]));
    }

    return { firstDayByVisitor, activeDaysByVisitor };
  }

  getRetentionCohorts(query: TimeRangeQuery, offsets?: number[]): RetentionCohort[] {
    const { firstDayByVisitor, activeDaysByVisitor } = this.loadVisitorDayActivity(query.service);
    return computeRetentionCohorts({
      firstDayByVisitor,
      activeDaysByVisitor,
      fromDay: utcDayIndex(query.fromMs),
      referenceDay: utcDayIndex(query.toMs),
      ...(offsets ? { offsets } : {})
    });
  }

  getImpactCorrelation(query: TimeRangeQuery): ImpactCorrelationBucket[] {
    const serviceClause = query.service ? " AND service = ?" : "";
    const params = query.service
      ? [query.fromMs, query.toMs, query.service]
      : [query.fromMs, query.toMs];

    const { activeDaysByVisitor } = this.loadVisitorDayActivity(query.service);

    const rows = this.db
      .prepare(
        `SELECT
           visitor_id,
           CAST(ts / ${MS_PER_DAY} AS INTEGER) AS day_idx,
           MAX(CASE WHEN type = 'span' THEN duration_ms END) AS max_latency_ms,
           SUM(CASE WHEN type = 'error' OR (type = 'span' AND (status = 'error' OR http_status >= 500)) THEN 1 ELSE 0 END) AS error_count
         FROM events
         WHERE visitor_id IS NOT NULL AND ts >= ? AND ts <= ?${serviceClause}
         GROUP BY visitor_id, day_idx`
      )
      .all(...params) as Array<{
      visitor_id: string;
      day_idx: number;
      max_latency_ms: number | null;
      error_count: number;
    }>;

    const observations: VisitorDayObservation[] = rows.map((r) => ({
      visitorId: r.visitor_id,
      dayIndex: Number(r.day_idx),
      maxLatencyMs: r.max_latency_ms !== null ? Number(r.max_latency_ms) : null,
      errorCount: Number(r.error_count ?? 0)
    }));

    return computeImpactCorrelation(observations, activeDaysByVisitor, utcDayIndex(query.toMs));
  }

  pruneOlderThan(cutoffMs: number): PruneResult {
    this.db.exec("BEGIN");
    try {
      const delOcc = this.db
        .prepare("DELETE FROM error_occurrences WHERE ts < ?")
        .run(cutoffMs);
      const delSpans = this.db.prepare("DELETE FROM spans WHERE ts < ?").run(cutoffMs);
      const delEvents = this.db.prepare("DELETE FROM events WHERE ts < ?").run(cutoffMs);
      const delGroups = this.db
        .prepare(
          `DELETE FROM error_groups
           WHERE fingerprint NOT IN (SELECT DISTINCT fingerprint FROM error_occurrences)`
        )
        .run();

      this.db.exec("COMMIT");
      return {
        deletedEvents: Number(delEvents.changes),
        deletedSpans: Number(delSpans.changes),
        deletedErrorOccurrences: Number(delOcc.changes),
        deletedErrorGroups: Number(delGroups.changes)
      };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}
