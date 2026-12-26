/**
 * @tracedock-dev/dashboard — Local-first SQLite `TelemetryStore` adapter.
 *
 * Supports:
 * - Zero-setup local observability via Node 22's built-in `node:sqlite`.
 * - User accounts (`users`), opaque session tokens (`auth_sessions`), and
 *   project isolation (`projects` + `project_id` columns on telemetry tables).
 * - Automatic idempotent schema migration when upgrading an older local DB.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ErrorEvent,
  ErrorSource,
  SpanKind,
  SpanStatus,
  TelemetryEvent
} from "@tracedock-dev/core";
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
} from "./stats";
import type {
  DailyTrendPoint,
  ErrorGroupDetail,
  ErrorGroupSummary,
  ErrorGroupsQuery,
  ImpactCorrelationBucket,
  OverviewMetrics,
  PageMetric,
  ProjectConnectionState,
  ProjectConnectionStatus,
  ProjectRecord,
  PruneResult,
  RecentTraceSummary,
  RecentTracesQuery,
  RetentionCohort,
  RouteMetric,
  SlowSpanContributor,
  TelemetryStore,
  TimeRangeQuery,
  TraceSpanNode,
  TraceWaterfall,
  UserRecord,
  UserWithPassword
} from "./types";

const CONNECTED_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  allowed_origins_json TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  last_event_at_ms INTEGER,
  last_server_event_at_ms INTEGER,
  last_browser_event_at_ms INTEGER,
  FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects (owner_id);

CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  project_id TEXT,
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
  project_id TEXT,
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
  project_id TEXT,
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

function safeParseStringArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

interface RawProjectRow {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  key_prefix: string;
  key_hash: string;
  allowed_origins_json: string;
  created_at_ms: number;
  last_event_at_ms: number | null;
  last_server_event_at_ms: number | null;
  last_browser_event_at_ms: number | null;
  last_error_at_ms: number | null;
  last_error_status: number | null;
  last_error_message: string | null;
  alert_enabled: number | null;
  alert_webhook_url: string | null;
  alert_error_rate_threshold: number | null;
  alert_p95_threshold_ms: number | null;
  last_alert_at_ms: number | null;
}

function mapProjectRow(row: RawProjectRow): ProjectRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    slug: row.slug,
    keyPrefix: row.key_prefix,
    keyHash: row.key_hash,
    allowedOrigins: safeParseStringArray(row.allowed_origins_json),
    createdAtMs: Number(row.created_at_ms),
    lastEventAtMs: row.last_event_at_ms !== null ? Number(row.last_event_at_ms) : null,
    lastServerEventAtMs:
      row.last_server_event_at_ms !== null ? Number(row.last_server_event_at_ms) : null,
    lastBrowserEventAtMs:
      row.last_browser_event_at_ms !== null ? Number(row.last_browser_event_at_ms) : null,
    lastErrorAtMs:
      row.last_error_at_ms !== null && row.last_error_at_ms !== undefined
        ? Number(row.last_error_at_ms)
        : null,
    lastErrorStatus:
      row.last_error_status !== null && row.last_error_status !== undefined
        ? Number(row.last_error_status)
        : null,
    lastErrorMessage: row.last_error_message ?? null,
    alertEnabled: Boolean(row.alert_enabled),
    alertWebhookUrl: row.alert_webhook_url ?? null,
    alertErrorRateThreshold:
      row.alert_error_rate_threshold !== null && row.alert_error_rate_threshold !== undefined
        ? Number(row.alert_error_rate_threshold)
        : 5,
    alertP95ThresholdMs:
      row.alert_p95_threshold_ms !== null && row.alert_p95_threshold_ms !== undefined
        ? Number(row.alert_p95_threshold_ms)
        : 1000,
    lastAlertAtMs:
      row.last_alert_at_ms !== null && row.last_alert_at_ms !== undefined
        ? Number(row.last_alert_at_ms)
        : null
  };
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
    this.migrateLegacyColumns();
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  /** Idempotent migration so existing local SQLite DBs upgrade without data loss. */
  private migrateLegacyColumns(): void {
    this.ensureColumn("events", "project_id", "TEXT");
    this.ensureColumn("spans", "project_id", "TEXT");
    this.ensureColumn("error_occurrences", "project_id", "TEXT");
    this.ensureColumn("projects", "last_error_at_ms", "INTEGER");
    this.ensureColumn("projects", "last_error_status", "INTEGER");
    this.ensureColumn("projects", "last_error_message", "TEXT");
    this.ensureColumn("projects", "alert_enabled", "INTEGER DEFAULT 0");
    this.ensureColumn("projects", "alert_webhook_url", "TEXT");
    this.ensureColumn("projects", "alert_error_rate_threshold", "REAL DEFAULT 5");
    this.ensureColumn("projects", "alert_p95_threshold_ms", "REAL DEFAULT 1000");
    this.ensureColumn("projects", "last_alert_at_ms", "INTEGER");
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_events_project_ts ON events (project_id, ts);
      CREATE INDEX IF NOT EXISTS idx_spans_project_ts ON spans (project_id, ts);
      CREATE INDEX IF NOT EXISTS idx_err_occ_project_ts ON error_occurrences (project_id, ts);
    `);
  }

  private buildScopeClause(
    query: { projectId?: string | undefined; service?: string | undefined },
    prefix = ""
  ): { sql: string; params: Array<string> } {
    const parts: string[] = [];
    const params: string[] = [];
    if (query.projectId) {
      parts.push(`${prefix}project_id = ?`);
      params.push(query.projectId);
    }
    if (query.service) {
      parts.push(`${prefix}service = ?`);
      params.push(query.service);
    }
    return {
      sql: parts.length > 0 ? ` AND ${parts.join(" AND ")}` : "",
      params
    };
  }

  async insertEvents(events: TelemetryEvent[], projectId: string | null = null): Promise<number> {
    if (events.length === 0) return 0;

    const insertEventStmt = this.db.prepare(`
      INSERT OR IGNORE INTO events (
        event_id, project_id, type, ts, service, env, release,
        trace_id, span_id, parent_span_id, session_id, visitor_id, user_id,
        route, path, http_method, http_status, duration_ms, status,
        fingerprint, action, metric, value, rating, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertSpanStmt = this.db.prepare(`
      INSERT OR IGNORE INTO spans (
        event_id, project_id, trace_id, span_id, parent_span_id, service, name, kind,
        start_ms, duration_ms, status, http_method, route, http_status,
        db_system, db_collection, db_operation, external_host, error_message,
        fingerprint, ts, visitor_id, session_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        event_id, project_id, fingerprint, ts, service, source, route,
        user_id, session_id, visitor_id, trace_id, handled, event_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const bumpGroupCountStmt = this.db.prepare(`
      UPDATE error_groups SET total_count = total_count + 1 WHERE fingerprint = ?
    `);

    let inserted = 0;
    let latestTs = 0;
    let sawServer = false;
    let sawBrowser = false;

    this.db.exec("BEGIN");
    try {
      for (const e of events) {
        const json = JSON.stringify(e);
        const res = insertEventStmt.run(
          e.event_id,
          projectId,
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

        if (e.ts > latestTs) latestTs = e.ts;
        if (e.type === "span" || (e.type === "error" && e.source === "server") || (e.type === "custom" && e.name === "tracedock.connected" && e.attributes?.runtime === "node")) {
          sawServer = true;
        }
        if (e.type === "page" || e.type === "vital" || (e.type === "error" && e.source === "browser")) {
          sawBrowser = true;
        }

        // Idempotency: skip secondary tables if this event_id was already ingested.
        if (Number(res.changes) === 0) continue;
        inserted += 1;

        if (e.type === "span" && e.trace_id && e.span_id) {
          insertSpanStmt.run(
            e.event_id,
            projectId,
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
            projectId,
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
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    if (projectId && (inserted > 0 || sawServer || sawBrowser)) {
      await this.recordProjectHeartbeat(projectId, {
        tsMs: latestTs || Date.now(),
        hasServer: sawServer,
        hasBrowser: sawBrowser
      });
    }

    return inserted;
  }

  async getServices(projectId?: string): Promise<string[]> {
    if (projectId) {
      const rows = this.db
        .prepare("SELECT DISTINCT service FROM events WHERE project_id = ? ORDER BY service ASC")
        .all(projectId) as Array<{ service: string }>;
      return rows.map((r) => r.service);
    }
    const rows = this.db
      .prepare("SELECT DISTINCT service FROM events ORDER BY service ASC")
      .all() as Array<{ service: string }>;
    return rows.map((r) => r.service);
  }

  async getOverview(query: TimeRangeQuery): Promise<OverviewMetrics> {
    const scope = this.buildScopeClause(query);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const httpRows = this.db
      .prepare(
        `SELECT duration_ms, status, http_status FROM spans
         WHERE kind = 'http' AND ts >= ? AND ts <= ?${scope.sql}`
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
         WHERE ts >= ? AND ts <= ?${scope.sql}`
      )
      .get(...params) as { sessions: number; visitors: number } | undefined;

    const cohorts = await this.getRetentionCohorts(query, [0, 1, 7]);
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

  async getRouteMetrics(query: TimeRangeQuery): Promise<RouteMetric[]> {
    const scope = this.buildScopeClause(query);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const httpRows = this.db
      .prepare(
        `SELECT trace_id, http_method, route, name, duration_ms, status, http_status
         FROM spans
         WHERE kind = 'http' AND ts >= ? AND ts <= ?${scope.sql}`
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

    const childRows = this.db
      .prepare(
        `SELECT trace_id, name, kind, duration_ms
         FROM spans
         WHERE kind != 'http' AND ts >= ? AND ts <= ?${scope.sql}`
      )
      .all(...params) as Array<{
      trace_id: string;
      name: string;
      kind: SpanKind;
      duration_ms: number;
    }>;

    const childrenByTrace = new Map<
      string,
      Array<{ name: string; kind: SpanKind; duration_ms: number }>
    >();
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
            sharePercent:
              totalRouteMs > 0 ? round2(Math.min(100, (stat.totalMs / totalRouteMs) * 100)) : 0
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

  async getRecentTraces(query: RecentTracesQuery): Promise<RecentTraceSummary[]> {
    const scope = this.buildScopeClause(query);
    const clauses: string[] = ["ts >= ?", "ts <= ?"];
    const params: Array<string | number> = [query.fromMs, query.toMs, ...scope.params];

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
         WHERE ${clauses.join(" AND ")}${scope.sql}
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

  async getTrace(traceId: string, projectId?: string): Promise<TraceWaterfall | null> {
    const scopeSql = projectId ? " AND project_id = ?" : "";
    const params = projectId ? [traceId, projectId] : [traceId];

    const rows = this.db
      .prepare(
        `SELECT
           event_id, project_id, trace_id, span_id, parent_span_id, service, name, kind,
           start_ms, duration_ms, status, http_method, route, http_status,
           db_system, db_collection, db_operation, external_host,
           error_message, fingerprint
         FROM spans
         WHERE trace_id = ?${scopeSql}
         ORDER BY start_ms ASC, duration_ms DESC`
      )
      .all(...params) as Array<{
      event_id: string;
      project_id: string | null;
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
      projectId: rows[0]!.project_id,
      startedAtMs: firstStart,
      totalDurationMs: round2(Math.max(0, lastEnd - firstStart)),
      status: hasError ? "error" : "ok",
      spans
    };
  }

  async getErrorGroups(query: ErrorGroupsQuery): Promise<ErrorGroupSummary[]> {
    const scope = this.buildScopeClause(query, "o.");
    const clauses: string[] = ["o.ts >= ?", "o.ts <= ?"];
    const params: Array<string | number> = [query.fromMs, query.toMs, ...scope.params];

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
           MAX(o.ts) AS last_seen_ms
         FROM error_occurrences o
         JOIN error_groups g ON g.fingerprint = o.fingerprint
         WHERE ${clauses.join(" AND ")}${scope.sql}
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
    }>;

    // Fetch latest sample occurrence scoped strictly to the same project/service
    // so two projects with the same error fingerprint never leak payloads.
    const latestSampleStmt = this.db.prepare(
      `SELECT route, trace_id, event_json
       FROM error_occurrences o
       WHERE o.fingerprint = ? AND o.ts >= ? AND o.ts <= ?${scope.sql}
       ORDER BY o.ts DESC
       LIMIT 1`
    );

    return rows.map((r) => {
      const sample = latestSampleStmt.get(
        r.fingerprint,
        query.fromMs,
        query.toMs,
        ...scope.params
      ) as { route: string | null; trace_id: string | null; event_json: string } | undefined;

      return {
        fingerprint: r.fingerprint,
        errorName: r.error_name,
        message: r.message,
        source: r.source,
        count: Number(r.count),
        affectedUsers: Number(r.affected_users),
        affectedSessions: Number(r.affected_sessions),
        firstSeenMs: Number(r.first_seen_ms),
        lastSeenMs: Number(r.last_seen_ms),
        sampleRoute: sample?.route ?? null,
        sampleTraceId: sample?.trace_id ?? null,
        sampleEvent: safeParseErrorEvent(sample?.event_json)
      };
    });
  }

  async getErrorGroupDetail(fingerprint: string, query: TimeRangeQuery): Promise<ErrorGroupDetail | null> {
    const groupRow = this.db
      .prepare(
        `SELECT fingerprint, error_name, message, source
         FROM error_groups WHERE fingerprint = ?`
      )
      .get(fingerprint) as
      | {
          fingerprint: string;
          error_name: string;
          message: string;
          source: ErrorSource;
        }
      | undefined;

    if (!groupRow) return null;

    const scope = this.buildScopeClause(query);
    const params = [fingerprint, query.fromMs, query.toMs, ...scope.params];

    const occRows = this.db
      .prepare(
        `SELECT ts, route, trace_id, user_id, visitor_id, session_id, event_json
         FROM error_occurrences
         WHERE fingerprint = ? AND ts >= ? AND ts <= ?${scope.sql}
         ORDER BY ts DESC`
      )
      .all(...params) as Array<{
      ts: number;
      route: string | null;
      trace_id: string | null;
      user_id: string | null;
      visitor_id: string | null;
      session_id: string | null;
      event_json: string;
    }>;

    if (query.projectId && occRows.length === 0) return null;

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

    const latest = occRows[0];

    return {
      fingerprint: groupRow.fingerprint,
      errorName: groupRow.error_name,
      message: groupRow.message,
      source: groupRow.source,
      count: occRows.length,
      affectedUsers: users.size,
      affectedSessions: sessions.size,
      firstSeenMs: occRows.length > 0 ? occRows[occRows.length - 1]!.ts : 0,
      lastSeenMs: latest?.ts ?? 0,
      sampleRoute: latest?.route ?? null,
      sampleTraceId: latest?.trace_id ?? null,
      sampleEvent: safeParseErrorEvent(latest?.event_json),
      trend,
      recentEvents
    };
  }

  async getPageMetrics(query: TimeRangeQuery): Promise<PageMetric[]> {
    const scope = this.buildScopeClause(query);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const pageRows = this.db
      .prepare(
        `SELECT path, action, duration_ms, session_id
         FROM events
         WHERE type = 'page' AND ts >= ? AND ts <= ?${scope.sql}`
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
         WHERE type = 'vital' AND ts >= ? AND ts <= ?${scope.sql}`
      )
      .all(...params) as Array<{
      path: string;
      metric: string | null;
      value: number | null;
    }>;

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

  private loadVisitorDayActivity(query: {
    projectId?: string | undefined;
    service?: string | undefined;
  }): {
    firstDayByVisitor: Map<string, number>;
    activeDaysByVisitor: Map<string, Set<number>>;
  } {
    const scope = this.buildScopeClause(query);
    const rows = this.db
      .prepare(
        `SELECT DISTINCT visitor_id, CAST(ts / ${MS_PER_DAY} AS INTEGER) AS day_idx
         FROM events
         WHERE visitor_id IS NOT NULL${scope.sql}`
      )
      .all(...scope.params) as Array<{ visitor_id: string; day_idx: number }>;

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

  async getRetentionCohorts(query: TimeRangeQuery, offsets?: number[]): Promise<RetentionCohort[]> {
    const { firstDayByVisitor, activeDaysByVisitor } = this.loadVisitorDayActivity(query);
    return computeRetentionCohorts({
      firstDayByVisitor,
      activeDaysByVisitor,
      fromDay: utcDayIndex(query.fromMs),
      referenceDay: utcDayIndex(query.toMs),
      ...(offsets ? { offsets } : {})
    });
  }

  async getImpactCorrelation(query: TimeRangeQuery): Promise<ImpactCorrelationBucket[]> {
    const scope = this.buildScopeClause(query);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const { activeDaysByVisitor } = this.loadVisitorDayActivity(query);

    const rows = this.db
      .prepare(
        `SELECT
           visitor_id,
           CAST(ts / ${MS_PER_DAY} AS INTEGER) AS day_idx,
           MAX(CASE WHEN type = 'span' THEN duration_ms END) AS max_latency_ms,
           SUM(CASE WHEN type = 'error' OR (type = 'span' AND (status = 'error' OR http_status >= 500)) THEN 1 ELSE 0 END) AS error_count
         FROM events
         WHERE visitor_id IS NOT NULL AND ts >= ? AND ts <= ?${scope.sql}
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

  async pruneOlderThan(cutoffMs: number): Promise<PruneResult> {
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

  // ---------------------------------------------------------------------------
  // Users & Sessions
  // ---------------------------------------------------------------------------

  async createUser(input: { email: string; name: string; passwordHash: string }): Promise<UserRecord> {
    const id = `usr_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const normalizedEmail = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const createdAtMs = Date.now();
    this.db
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, created_at_ms)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, normalizedEmail, name, input.passwordHash, createdAtMs);
    return { id, email: normalizedEmail, name, createdAtMs };
  }

  async findUserByEmail(email: string): Promise<UserWithPassword | null> {
    const row = this.db
      .prepare(
        `SELECT id, email, name, password_hash, created_at_ms
         FROM users WHERE email = ?`
      )
      .get(email.trim().toLowerCase()) as
      | {
          id: string;
          email: string;
          name: string;
          password_hash: string;
          created_at_ms: number;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      passwordHash: row.password_hash,
      createdAtMs: Number(row.created_at_ms)
    };
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const row = this.db
      .prepare(`SELECT id, email, name, created_at_ms FROM users WHERE id = ?`)
      .get(userId) as
      | { id: string; email: string; name: string; created_at_ms: number }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAtMs: Number(row.created_at_ms)
    };
  }

  async createAuthSession(input: { tokenHash: string; userId: string; expiresAtMs: number }): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, created_at_ms, expires_at_ms)
         VALUES (?, ?, ?, ?)`
      )
      .run(input.tokenHash, input.userId, Date.now(), input.expiresAtMs);
  }

  async findUserBySessionTokenHash(tokenHash: string, nowMs = Date.now()): Promise<UserRecord | null> {
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.name, u.created_at_ms, s.expires_at_ms
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          id: string;
          email: string;
          name: string;
          created_at_ms: number;
          expires_at_ms: number;
        }
      | undefined;
    if (!row) return null;
    if (Number(row.expires_at_ms) <= nowMs) {
      await this.deleteAuthSession(tokenHash);
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAtMs: Number(row.created_at_ms)
    };
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    this.db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(tokenHash);
  }

  async pruneExpiredSessions(nowMs = Date.now()): Promise<number> {
    const res = this.db
      .prepare("DELETE FROM auth_sessions WHERE expires_at_ms <= ?")
      .run(nowMs);
    return Number(res.changes);
  }

  // ---------------------------------------------------------------------------
  // Projects & Per-Project Keys
  // ---------------------------------------------------------------------------

  async createProject(input: {
    ownerId: string;
    name: string;
    slug: string;
    keyHash: string;
    keyPrefix: string;
    allowedOrigins: string[];
  }): Promise<ProjectRecord> {
    const id = `prj_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const createdAtMs = Date.now();
    const originsJson = JSON.stringify(input.allowedOrigins);
    this.db
      .prepare(
        `INSERT INTO projects (
          id, owner_id, name, slug, key_prefix, key_hash,
          allowed_origins_json, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.ownerId,
        input.name.trim(),
        input.slug,
        input.keyPrefix,
        input.keyHash,
        originsJson,
        createdAtMs
      );
    return {
      id,
      ownerId: input.ownerId,
      name: input.name.trim(),
      slug: input.slug,
      keyPrefix: input.keyPrefix,
      keyHash: input.keyHash,
      allowedOrigins: input.allowedOrigins,
      createdAtMs,
      lastEventAtMs: null,
      lastServerEventAtMs: null,
      lastBrowserEventAtMs: null,
      lastErrorAtMs: null,
      lastErrorStatus: null,
      lastErrorMessage: null,
      alertEnabled: false,
      alertWebhookUrl: null,
      alertErrorRateThreshold: 5,
      alertP95ThresholdMs: 1000,
      lastAlertAtMs: null
    };
  }

  async listProjectsByOwner(ownerId: string): Promise<ProjectRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM projects
         WHERE owner_id = ?
         ORDER BY COALESCE(last_event_at_ms, created_at_ms) DESC`
      )
      .all(ownerId) as unknown as RawProjectRow[];
    return rows.map(mapProjectRow);
  }

  async findProjectById(projectId: string): Promise<ProjectRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ?")
      .get(projectId) as RawProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  async findProjectByIdForOwner(projectId: string, ownerId: string): Promise<ProjectRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ? AND owner_id = ?")
      .get(projectId, ownerId) as RawProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  async findProjectByKeyHash(keyHash: string): Promise<ProjectRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE key_hash = ?")
      .get(keyHash) as RawProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  async updateProject(
    projectId: string,
    ownerId: string,
    updates: {
      name?: string;
      allowedOrigins?: string[];
      alertEnabled?: boolean;
      alertWebhookUrl?: string | null;
      alertErrorRateThreshold?: number;
      alertP95ThresholdMs?: number;
    }
  ): Promise<ProjectRecord | null> {
    const existing = await this.findProjectByIdForOwner(projectId, ownerId);
    if (!existing) return null;
    const nextName = updates.name?.trim() || existing.name;
    const nextOrigins = updates.allowedOrigins ?? existing.allowedOrigins;
    const nextAlertEnabled =
      updates.alertEnabled !== undefined ? (updates.alertEnabled ? 1 : 0) : existing.alertEnabled ? 1 : 0;
    const nextWebhook =
      updates.alertWebhookUrl !== undefined ? updates.alertWebhookUrl : existing.alertWebhookUrl;
    const nextErrThreshold =
      updates.alertErrorRateThreshold !== undefined
        ? Math.max(0.1, Math.min(100, updates.alertErrorRateThreshold))
        : existing.alertErrorRateThreshold;
    const nextP95Threshold =
      updates.alertP95ThresholdMs !== undefined
        ? Math.max(50, Math.min(60_000, updates.alertP95ThresholdMs))
        : existing.alertP95ThresholdMs;

    this.db
      .prepare(
        `UPDATE projects SET
           name = ?,
           allowed_origins_json = ?,
           alert_enabled = ?,
           alert_webhook_url = ?,
           alert_error_rate_threshold = ?,
           alert_p95_threshold_ms = ?
         WHERE id = ? AND owner_id = ?`
      )
      .run(
        nextName,
        JSON.stringify(nextOrigins),
        nextAlertEnabled,
        nextWebhook,
        nextErrThreshold,
        nextP95Threshold,
        projectId,
        ownerId
      );
    return this.findProjectByIdForOwner(projectId, ownerId);
  }

  async markProjectAlertSent(projectId: string, tsMs = Date.now()): Promise<void> {
    this.db
      .prepare("UPDATE projects SET last_alert_at_ms = ? WHERE id = ?")
      .run(tsMs, projectId);
  }

  async rotateProjectKey(
    projectId: string,
    ownerId: string,
    keyHash: string,
    keyPrefix: string
  ): Promise<ProjectRecord | null> {
    const res = this.db
      .prepare("UPDATE projects SET key_hash = ?, key_prefix = ? WHERE id = ? AND owner_id = ?")
      .run(keyHash, keyPrefix, projectId, ownerId);
    if (Number(res.changes) === 0) return null;
    return this.findProjectByIdForOwner(projectId, ownerId);
  }

  async deleteProject(projectId: string, ownerId: string): Promise<boolean> {
    const existing = await this.findProjectByIdForOwner(projectId, ownerId);
    if (!existing) return false;

    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM error_occurrences WHERE project_id = ?").run(projectId);
      this.db.prepare("DELETE FROM spans WHERE project_id = ?").run(projectId);
      this.db.prepare("DELETE FROM events WHERE project_id = ?").run(projectId);
      this.db
        .prepare(
          `DELETE FROM error_groups
           WHERE fingerprint NOT IN (SELECT DISTINCT fingerprint FROM error_occurrences)`
        )
        .run();
      this.db
        .prepare("DELETE FROM projects WHERE id = ? AND owner_id = ?")
        .run(projectId, ownerId);
      this.db.exec("COMMIT");
      return true;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  async recordProjectHeartbeat(
    projectId: string,
    input: { tsMs: number; hasServer: boolean; hasBrowser: boolean }
  ): Promise<void> {
    this.db
      .prepare(
        `UPDATE projects SET
           last_event_at_ms = MAX(COALESCE(last_event_at_ms, 0), ?),
           last_server_event_at_ms = CASE
             WHEN ? = 1 THEN MAX(COALESCE(last_server_event_at_ms, 0), ?)
             ELSE last_server_event_at_ms
           END,
           last_browser_event_at_ms = CASE
             WHEN ? = 1 THEN MAX(COALESCE(last_browser_event_at_ms, 0), ?)
             ELSE last_browser_event_at_ms
           END
         WHERE id = ?`
      )
      .run(
        input.tsMs,
        input.hasServer ? 1 : 0,
        input.tsMs,
        input.hasBrowser ? 1 : 0,
        input.tsMs,
        projectId
      );
  }

  async recordProjectError(
    projectId: string,
    input: { status: number; message: string; tsMs?: number }
  ): Promise<void> {
    const ts = input.tsMs ?? Date.now();
    this.db
      .prepare(
        `UPDATE projects SET
           last_error_at_ms = ?,
           last_error_status = ?,
           last_error_message = ?
         WHERE id = ?`
      )
      .run(ts, input.status, input.message.slice(0, 240), projectId);
  }

  async getProjectConnectionStatus(projectId: string, nowMs = Date.now()): Promise<ProjectConnectionStatus> {
    const project = await this.findProjectById(projectId);
    if (!project) {
      return {
        state: "waiting",
        lastEventAtMs: null,
        lastServerEventAtMs: null,
        lastBrowserEventAtMs: null,
        serverConnected: false,
        browserConnected: false,
        totalEvents: 0,
        lastError: null
      };
    }

    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM events WHERE project_id = ?")
      .get(projectId) as { count: number } | undefined;

    const totalEvents = Number(row?.count ?? 0);
    const last = project.lastEventAtMs;
    let state: ProjectConnectionState = "waiting";
    if (last !== null) {
      state = nowMs - last <= CONNECTED_WINDOW_MS ? "connected" : "idle";
    }

    const showLastError =
      project.lastErrorAtMs !== null &&
      project.lastErrorStatus !== null &&
      project.lastErrorMessage !== null &&
      (last === null || project.lastErrorAtMs >= last - 2_000) &&
      nowMs - project.lastErrorAtMs <= 30 * 60 * 1000;

    return {
      state,
      lastEventAtMs: project.lastEventAtMs,
      lastServerEventAtMs: project.lastServerEventAtMs,
      lastBrowserEventAtMs: project.lastBrowserEventAtMs,
      serverConnected: project.lastServerEventAtMs !== null,
      browserConnected: project.lastBrowserEventAtMs !== null,
      totalEvents,
      lastError: showLastError
        ? {
            status: project.lastErrorStatus!,
            message: project.lastErrorMessage!,
            atMs: project.lastErrorAtMs!
          }
        : null
    };
  }

  async getLegacyEventCount(): Promise<number> {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM events WHERE project_id IS NULL")
      .get() as { count: number } | undefined;
    return Number(row?.count ?? 0);
  }

  async assignLegacyEventsToProject(projectId: string, services?: string[]): Promise<number> {
    const filter = services && services.length > 0;
    const placeholders = filter ? services.map(() => "?").join(", ") : "";
    const whereClause = filter
      ? `project_id IS NULL AND service IN (${placeholders})`
      : "project_id IS NULL";
    const params = filter ? [projectId, ...services] : [projectId];

    this.db.exec("BEGIN");
    try {
      const evRes = this.db
        .prepare(`UPDATE events SET project_id = ? WHERE ${whereClause}`)
        .run(...params);
      this.db
        .prepare(`UPDATE spans SET project_id = ? WHERE ${whereClause}`)
        .run(...params);
      this.db
        .prepare(`UPDATE error_occurrences SET project_id = ? WHERE ${whereClause}`)
        .run(...params);

      const stats = this.db
        .prepare(
          `SELECT
             MAX(ts) AS max_ts,
             MAX(CASE WHEN type = 'span' OR (type = 'error' AND source_hint = 'server') THEN ts END) AS max_srv,
             MAX(CASE WHEN type IN ('page', 'vital') THEN ts END) AS max_web
           FROM (
             SELECT ts, type, json_extract(payload_json, '$.source') AS source_hint
             FROM events WHERE project_id = ?
           )`
        )
        .get(projectId) as
        | { max_ts: number | null; max_srv: number | null; max_web: number | null }
        | undefined;

      if (stats?.max_ts) {
        await this.recordProjectHeartbeat(projectId, {
          tsMs: Number(stats.max_ts),
          hasServer: stats.max_srv !== null,
          hasBrowser: stats.max_web !== null
        });
      }

      this.db.exec("COMMIT");
      return Number(evRes.changes);
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}
