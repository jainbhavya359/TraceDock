/**
 * @tracedock-dev/dashboard — PostgreSQL `TelemetryStore` adapter (Neon / Supabase / RDS).
 *
 * Designed for serverless hosts like Vercel where local SQLite files are ephemeral:
 * - Uses `pg.Pool` (`max: 5`) suited for pooled serverless connections.
 * - Lazily runs idempotent `CREATE TABLE IF NOT EXISTS` migrations once per
 *   cold start so deployments work even before running a manual SQL script.
 * - Reuses the exact statistical helpers in `./stats` for 100% parity with SQLite.
 */
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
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

const CONNECTED_WINDOW_MS = 15 * 60 * 1000;

const PG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  created_at_ms   BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash      TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at_ms   BIGINT NOT NULL,
  expires_at_ms   BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions (expires_at_ms);

CREATE TABLE IF NOT EXISTS projects (
  id                         TEXT PRIMARY KEY,
  owner_id                   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name                       TEXT NOT NULL,
  slug                       TEXT NOT NULL,
  key_prefix                 TEXT NOT NULL,
  key_hash                   TEXT NOT NULL UNIQUE,
  allowed_origins_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at_ms              BIGINT NOT NULL,
  last_event_at_ms           BIGINT,
  last_server_event_at_ms    BIGINT,
  last_browser_event_at_ms   BIGINT,
  last_error_at_ms           BIGINT,
  last_error_status          INTEGER,
  last_error_message         TEXT,
  alert_enabled              BOOLEAN NOT NULL DEFAULT FALSE,
  alert_webhook_url          TEXT,
  alert_error_rate_threshold DOUBLE PRECISION NOT NULL DEFAULT 5,
  alert_p95_threshold_ms     DOUBLE PRECISION NOT NULL DEFAULT 1000,
  last_alert_at_ms           BIGINT
);

CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects (owner_id);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS last_error_at_ms BIGINT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS last_error_status INTEGER;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS last_error_message TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS alert_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS alert_webhook_url TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS alert_error_rate_threshold DOUBLE PRECISION NOT NULL DEFAULT 5;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS alert_p95_threshold_ms DOUBLE PRECISION NOT NULL DEFAULT 1000;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS last_alert_at_ms BIGINT;

CREATE TABLE IF NOT EXISTS events (
  event_id        TEXT PRIMARY KEY,
  project_id      TEXT REFERENCES projects (id) ON DELETE CASCADE,
  type            TEXT NOT NULL,
  ts              BIGINT NOT NULL,
  service         TEXT NOT NULL,
  env             TEXT,
  release         TEXT,
  trace_id        TEXT,
  span_id         TEXT,
  parent_span_id  TEXT,
  session_id      TEXT,
  visitor_id      TEXT,
  user_id         TEXT,
  route           TEXT,
  path            TEXT,
  http_method     TEXT,
  http_status     INTEGER,
  duration_ms     DOUBLE PRECISION,
  status          TEXT,
  fingerprint     TEXT,
  action          TEXT,
  metric          TEXT,
  value           DOUBLE PRECISION,
  rating          TEXT,
  payload_json    JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_project_ts ON events (project_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_events_type_ts ON events (type, ts DESC);
CREATE INDEX IF NOT EXISTS idx_events_trace_id ON events (trace_id);
CREATE INDEX IF NOT EXISTS idx_events_visitor_ts ON events (project_id, visitor_id, ts);
CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events (project_id, session_id, ts);

CREATE TABLE IF NOT EXISTS spans (
  event_id        TEXT PRIMARY KEY,
  project_id      TEXT REFERENCES projects (id) ON DELETE CASCADE,
  trace_id        TEXT NOT NULL,
  span_id         TEXT NOT NULL,
  parent_span_id  TEXT,
  service         TEXT NOT NULL,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL,
  start_ms        DOUBLE PRECISION NOT NULL,
  duration_ms     DOUBLE PRECISION NOT NULL,
  status          TEXT NOT NULL,
  http_method     TEXT,
  route           TEXT,
  http_status     INTEGER,
  db_system       TEXT,
  db_collection   TEXT,
  db_operation    TEXT,
  external_host   TEXT,
  error_message   TEXT,
  fingerprint     TEXT,
  ts              BIGINT NOT NULL,
  visitor_id      TEXT,
  session_id      TEXT
);

CREATE INDEX IF NOT EXISTS idx_spans_project_ts ON spans (project_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_spans_project_route_ts ON spans (project_id, route, ts DESC);
CREATE INDEX IF NOT EXISTS idx_spans_trace_id ON spans (trace_id);
CREATE INDEX IF NOT EXISTS idx_spans_kind_ts ON spans (project_id, kind, ts DESC);

CREATE TABLE IF NOT EXISTS error_groups (
  fingerprint       TEXT PRIMARY KEY,
  error_name        TEXT NOT NULL,
  message           TEXT NOT NULL,
  source            TEXT NOT NULL,
  first_seen_ms     BIGINT NOT NULL,
  last_seen_ms      BIGINT NOT NULL,
  total_count       INTEGER NOT NULL DEFAULT 0,
  sample_route      TEXT,
  sample_trace_id   TEXT,
  sample_event_json JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS error_occurrences (
  event_id      TEXT PRIMARY KEY,
  project_id    TEXT REFERENCES projects (id) ON DELETE CASCADE,
  fingerprint   TEXT NOT NULL REFERENCES error_groups (fingerprint) ON DELETE CASCADE,
  ts            BIGINT NOT NULL,
  service       TEXT NOT NULL,
  source        TEXT NOT NULL,
  route         TEXT,
  user_id       TEXT,
  session_id    TEXT,
  visitor_id    TEXT,
  trace_id      TEXT,
  handled       BOOLEAN NOT NULL,
  event_json    JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_err_occ_project_ts ON error_occurrences (project_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_err_occ_fp_ts ON error_occurrences (fingerprint, ts DESC);
CREATE INDEX IF NOT EXISTS idx_err_occ_visitor_ts ON error_occurrences (project_id, visitor_id, ts);
`;

function parseErrorEvent(val: unknown): ErrorEvent | null {
  if (!val) return null;
  if (typeof val === "object") return val as ErrorEvent;
  if (typeof val === "string") {
    try {
      return JSON.parse(val) as ErrorEvent;
    } catch {
      return null;
    }
  }
  return null;
}

function parseOrigins(val: unknown): string[] {
  if (Array.isArray(val)) return val.filter((x): x is string => typeof x === "string");
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

interface RawPgProjectRow {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  key_prefix: string;
  key_hash: string;
  allowed_origins_json: unknown;
  created_at_ms: string | number;
  last_event_at_ms: string | number | null;
  last_server_event_at_ms: string | number | null;
  last_browser_event_at_ms: string | number | null;
  last_error_at_ms: string | number | null;
  last_error_status: number | null;
  last_error_message: string | null;
  alert_enabled: boolean | null;
  alert_webhook_url: string | null;
  alert_error_rate_threshold: string | number | null;
  alert_p95_threshold_ms: string | number | null;
  last_alert_at_ms: string | number | null;
}

function mapPgProjectRow(row: RawPgProjectRow): ProjectRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    slug: row.slug,
    keyPrefix: row.key_prefix,
    keyHash: row.key_hash,
    allowedOrigins: parseOrigins(row.allowed_origins_json),
    createdAtMs: Number(row.created_at_ms),
    lastEventAtMs: row.last_event_at_ms !== null ? Number(row.last_event_at_ms) : null,
    lastServerEventAtMs:
      row.last_server_event_at_ms !== null ? Number(row.last_server_event_at_ms) : null,
    lastBrowserEventAtMs:
      row.last_browser_event_at_ms !== null ? Number(row.last_browser_event_at_ms) : null,
    lastErrorAtMs: row.last_error_at_ms !== null ? Number(row.last_error_at_ms) : null,
    lastErrorStatus: row.last_error_status !== null ? Number(row.last_error_status) : null,
    lastErrorMessage: row.last_error_message ?? null,
    alertEnabled: Boolean(row.alert_enabled),
    alertWebhookUrl: row.alert_webhook_url ?? null,
    alertErrorRateThreshold:
      row.alert_error_rate_threshold !== null ? Number(row.alert_error_rate_threshold) : 5,
    alertP95ThresholdMs:
      row.alert_p95_threshold_ms !== null ? Number(row.alert_p95_threshold_ms) : 1000,
    lastAlertAtMs: row.last_alert_at_ms !== null ? Number(row.last_alert_at_ms) : null
  };
}

export class PostgresTelemetryStore implements TelemetryStore {
  private readonly pool: Pool;
  private initPromise: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000
    });
  }

  private async ensureSchema(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.pool.query(PG_SCHEMA_SQL).then(
        () => undefined,
        (err) => {
          this.initPromise = null;
          throw err;
        }
      );
    }
    return this.initPromise;
  }

  private async withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  private buildScopeClause(
    query: { projectId?: string | undefined; service?: string | undefined },
    startIndex: number,
    prefix = ""
  ): { sql: string; params: string[]; nextIndex: number } {
    const parts: string[] = [];
    const params: string[] = [];
    let idx = startIndex;
    if (query.projectId) {
      parts.push(`${prefix}project_id = $${idx++}`);
      params.push(query.projectId);
    }
    if (query.service) {
      parts.push(`${prefix}service = $${idx++}`);
      params.push(query.service);
    }
    return {
      sql: parts.length > 0 ? ` AND ${parts.join(" AND ")}` : "",
      params,
      nextIndex: idx
    };
  }

  async insertEvents(events: TelemetryEvent[], projectId: string | null = null): Promise<number> {
    if (events.length === 0) return 0;

    let inserted = 0;
    let latestTs = 0;
    let sawServer = false;
    let sawBrowser = false;

    await this.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        for (const e of events) {
          const json = JSON.stringify(e);
          const evRes = await client.query(
            `INSERT INTO events (
              event_id, project_id, type, ts, service, env, release,
              trace_id, span_id, parent_span_id, session_id, visitor_id, user_id,
              route, path, http_method, http_status, duration_ms, status,
              fingerprint, action, metric, value, rating, payload_json
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25::jsonb
            ) ON CONFLICT (event_id) DO NOTHING`,
            [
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
            ]
          );

          if (e.ts > latestTs) latestTs = e.ts;
          if (
            e.type === "span" ||
            (e.type === "error" && e.source === "server") ||
            (e.type === "custom" &&
              e.name === "tracedock.connected" &&
              e.attributes?.runtime === "node")
          ) {
            sawServer = true;
          }
          if (
            e.type === "page" ||
            e.type === "vital" ||
            (e.type === "error" && e.source === "browser")
          ) {
            sawBrowser = true;
          }

          if ((evRes.rowCount ?? 0) === 0) continue;
          inserted += 1;

          if (e.type === "span" && e.trace_id && e.span_id) {
            await client.query(
              `INSERT INTO spans (
                event_id, project_id, trace_id, span_id, parent_span_id, service, name, kind,
                start_ms, duration_ms, status, http_method, route, http_status,
                db_system, db_collection, db_operation, external_host, error_message,
                fingerprint, ts, visitor_id, session_id
              ) VALUES (
                $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23
              ) ON CONFLICT (event_id) DO NOTHING`,
              [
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
              ]
            );
          }

          if (e.type === "error") {
            await client.query(
              `INSERT INTO error_groups (
                fingerprint, error_name, message, source,
                first_seen_ms, last_seen_ms, total_count,
                sample_route, sample_trace_id, sample_event_json
              ) VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9::jsonb)
              ON CONFLICT (fingerprint) DO UPDATE SET
                first_seen_ms = LEAST(error_groups.first_seen_ms, EXCLUDED.first_seen_ms),
                last_seen_ms = GREATEST(error_groups.last_seen_ms, EXCLUDED.last_seen_ms),
                sample_route = COALESCE(EXCLUDED.sample_route, error_groups.sample_route),
                sample_trace_id = COALESCE(EXCLUDED.sample_trace_id, error_groups.sample_trace_id),
                sample_event_json = CASE
                  WHEN EXCLUDED.last_seen_ms >= error_groups.last_seen_ms THEN EXCLUDED.sample_event_json
                  ELSE error_groups.sample_event_json
                END`,
              [
                e.fingerprint,
                e.error_name,
                e.message,
                e.source,
                e.ts,
                e.ts,
                e.route ?? null,
                e.trace_id ?? null,
                json
              ]
            );
            const occRes = await client.query(
              `INSERT INTO error_occurrences (
                event_id, project_id, fingerprint, ts, service, source, route,
                user_id, session_id, visitor_id, trace_id, handled, event_json
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
              ON CONFLICT (event_id) DO NOTHING`,
              [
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
                Boolean(e.handled),
                json
              ]
            );
            if ((occRes.rowCount ?? 0) > 0) {
              await client.query(
                "UPDATE error_groups SET total_count = total_count + 1 WHERE fingerprint = $1",
                [e.fingerprint]
              );
            }
          }
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    });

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
    await this.ensureSchema();
    const res = projectId
      ? await this.pool.query<{ service: string }>(
          "SELECT DISTINCT service FROM events WHERE project_id = $1 ORDER BY service ASC",
          [projectId]
        )
      : await this.pool.query<{ service: string }>(
          "SELECT DISTINCT service FROM events ORDER BY service ASC"
        );
    return res.rows.map((r) => r.service);
  }

  async getOverview(query: TimeRangeQuery): Promise<OverviewMetrics> {
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 3);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const [httpRes, actRes, cohorts] = await Promise.all([
      this.pool.query<{ duration_ms: number; status: SpanStatus; http_status: number | null }>(
        `SELECT duration_ms, status, http_status FROM spans
         WHERE kind = 'http' AND ts >= $1 AND ts <= $2${scope.sql}`,
        params
      ),
      this.pool.query<{ sessions: string; visitors: string }>(
        `SELECT
           COUNT(DISTINCT session_id) AS sessions,
           COUNT(DISTINCT visitor_id) AS visitors
         FROM events
         WHERE ts >= $1 AND ts <= $2${scope.sql}`,
        params
      ),
      this.getRetentionCohorts(query, [0, 1, 7])
    ]);

    const durations = httpRes.rows.map((r) => Number(r.duration_ms));
    const totalRequests = httpRes.rows.length;
    const errorCount = httpRes.rows.filter(
      (r) => r.status === "error" || (r.http_status !== null && Number(r.http_status) >= 500)
    ).length;

    const d1 = aggregateCohortOffset(cohorts, 1);
    const d7 = aggregateCohortOffset(cohorts, 7);

    return {
      totalRequests,
      errorCount,
      errorRate: totalRequests > 0 ? round2((errorCount / totalRequests) * 100) : 0,
      p50LatencyMs: percentile(durations, 50),
      p95LatencyMs: percentile(durations, 95),
      p99LatencyMs: percentile(durations, 99),
      activeSessions: Number(actRes.rows[0]?.sessions ?? 0),
      uniqueVisitors: Number(actRes.rows[0]?.visitors ?? 0),
      d1RetentionRate: d1.rate,
      d1CohortSize: d1.cohortSize,
      d7RetentionRate: d7.rate,
      d7CohortSize: d7.cohortSize
    };
  }

  async getRouteMetrics(query: TimeRangeQuery): Promise<RouteMetric[]> {
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 3);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const [httpRes, childRes] = await Promise.all([
      this.pool.query<{
        trace_id: string;
        http_method: string | null;
        route: string | null;
        name: string;
        duration_ms: number;
        status: SpanStatus;
        http_status: number | null;
      }>(
        `SELECT trace_id, http_method, route, name, duration_ms, status, http_status
         FROM spans
         WHERE kind = 'http' AND ts >= $1 AND ts <= $2${scope.sql}`,
        params
      ),
      this.pool.query<{ trace_id: string; name: string; kind: SpanKind; duration_ms: number }>(
        `SELECT trace_id, name, kind, duration_ms
         FROM spans
         WHERE kind != 'http' AND ts >= $1 AND ts <= $2${scope.sql}`,
        params
      )
    ]);

    const childrenByTrace = new Map<
      string,
      Array<{ name: string; kind: SpanKind; duration_ms: number }>
    >();
    for (const child of childRes.rows) {
      const normalized = { ...child, duration_ms: Number(child.duration_ms) };
      const list = childrenByTrace.get(child.trace_id);
      if (list) list.push(normalized);
      else childrenByTrace.set(child.trace_id, [normalized]);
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

    for (const row of httpRes.rows) {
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

      const dur = Number(row.duration_ms);
      entry.durations.push(dur);
      const status = row.http_status !== null ? Number(row.http_status) : null;
      if (status !== null && status >= 400 && status < 500) entry.error4xx += 1;
      const is5xx = status !== null && status >= 500;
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
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 3);
    const clauses: string[] = ["ts >= $1", "ts <= $2"];
    const params: Array<string | number> = [query.fromMs, query.toMs, ...scope.params];
    let idx = scope.nextIndex;

    if (query.route) {
      clauses.push(`route = $${idx++}`);
      params.push(query.route);
    }
    const limit = Math.max(1, Math.min(200, query.limit ?? 50));
    params.push(limit);

    const res = await this.pool.query<{
      trace_id: string;
      service: string;
      method: string | null;
      route: string | null;
      has_error: number;
      http_status: number | null;
      total_duration_ms: number;
      span_count: string;
      started_at_ms: number;
    }>(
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
       ${query.onlyErrors ? "HAVING MAX(CASE WHEN status = 'error' OR http_status >= 500 THEN 1 ELSE 0 END) = 1" : ""}
       ORDER BY started_at_ms DESC
       LIMIT $${idx}`,
      params
    );

    return res.rows.map((r) => ({
      traceId: r.trace_id,
      service: r.service,
      method: r.method,
      route: r.route,
      status: Number(r.has_error) > 0 ? "error" : "ok",
      httpStatus: r.http_status !== null ? Number(r.http_status) : null,
      durationMs: round2(Math.max(0, Number(r.total_duration_ms))),
      spanCount: Number(r.span_count),
      startedAtMs: Number(r.started_at_ms)
    }));
  }

  async getTrace(traceId: string, projectId?: string): Promise<TraceWaterfall | null> {
    await this.ensureSchema();
    const res = await this.pool.query<{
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
    }>(
      `SELECT
         event_id, project_id, trace_id, span_id, parent_span_id, service, name, kind,
         start_ms, duration_ms, status, http_method, route, http_status,
         db_system, db_collection, db_operation, external_host,
         error_message, fingerprint
       FROM spans
       WHERE trace_id = $1${projectId ? " AND project_id = $2" : ""}
       ORDER BY start_ms ASC, duration_ms DESC`,
      projectId ? [traceId, projectId] : [traceId]
    );

    if (res.rows.length === 0) return null;

    const firstStart = Math.min(...res.rows.map((r) => Number(r.start_ms)));
    const lastEnd = Math.max(...res.rows.map((r) => Number(r.start_ms) + Number(r.duration_ms)));
    const hasError = res.rows.some((r) => r.status === "error");

    const spans: TraceSpanNode[] = res.rows.map((r) => ({
      eventId: r.event_id,
      spanId: r.span_id,
      parentSpanId: r.parent_span_id,
      name: r.name,
      kind: r.kind,
      startMs: Number(r.start_ms),
      durationMs: round2(Number(r.duration_ms)),
      offsetMs: round2(Math.max(0, Number(r.start_ms) - firstStart)),
      status: r.status,
      httpMethod: r.http_method,
      route: r.route,
      httpStatus: r.http_status !== null ? Number(r.http_status) : null,
      dbSystem: r.db_system,
      dbCollection: r.db_collection,
      dbOperation: r.db_operation,
      externalHost: r.external_host,
      errorMessage: r.error_message,
      fingerprint: r.fingerprint
    }));

    return {
      traceId,
      service: res.rows[0]!.service,
      projectId: res.rows[0]!.project_id,
      startedAtMs: firstStart,
      totalDurationMs: round2(Math.max(0, lastEnd - firstStart)),
      status: hasError ? "error" : "ok",
      spans
    };
  }

  async getErrorGroups(query: ErrorGroupsQuery): Promise<ErrorGroupSummary[]> {
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 3, "o.");
    const clauses: string[] = ["o.ts >= $1", "o.ts <= $2"];
    const params: Array<string | number> = [query.fromMs, query.toMs, ...scope.params];
    let idx = scope.nextIndex;

    if (query.source) {
      clauses.push(`o.source = $${idx++}`);
      params.push(query.source);
    }
    const limit = Math.max(1, Math.min(200, query.limit ?? 50));
    params.push(limit);

    const res = await this.pool.query<{
      fingerprint: string;
      error_name: string;
      message: string;
      source: ErrorSource;
      count: string;
      affected_users: string;
      affected_sessions: string;
      first_seen_ms: string;
      last_seen_ms: string;
    }>(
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
       GROUP BY g.fingerprint, g.error_name, g.message, g.source
       ORDER BY count DESC, last_seen_ms DESC
       LIMIT $${idx}`,
      params
    );

    const sampleScope = this.buildScopeClause(query, 4, "o.");
    return Promise.all(
      res.rows.map(async (r) => {
        const sampleRes = await this.pool.query<{
          route: string | null;
          trace_id: string | null;
          event_json: unknown;
        }>(
          `SELECT o.route, o.trace_id, o.event_json
           FROM error_occurrences o
           WHERE o.fingerprint = $1 AND o.ts >= $2 AND o.ts <= $3${sampleScope.sql}
           ORDER BY o.ts DESC
           LIMIT 1`,
          [r.fingerprint, query.fromMs, query.toMs, ...sampleScope.params]
        );
        const sample = sampleRes.rows[0];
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
          sampleEvent: parseErrorEvent(sample?.event_json)
        };
      })
    );
  }

  async getErrorGroupDetail(
    fingerprint: string,
    query: TimeRangeQuery
  ): Promise<ErrorGroupDetail | null> {
    await this.ensureSchema();
    const groupRes = await this.pool.query<{
      fingerprint: string;
      error_name: string;
      message: string;
      source: ErrorSource;
    }>(
      `SELECT fingerprint, error_name, message, source FROM error_groups WHERE fingerprint = $1`,
      [fingerprint]
    );
    const groupRow = groupRes.rows[0];
    if (!groupRow) return null;

    const scope = this.buildScopeClause(query, 4);
    const occRes = await this.pool.query<{
      ts: string;
      route: string | null;
      trace_id: string | null;
      user_id: string | null;
      visitor_id: string | null;
      session_id: string | null;
      event_json: unknown;
    }>(
      `SELECT ts, route, trace_id, user_id, visitor_id, session_id, event_json
       FROM error_occurrences
       WHERE fingerprint = $1 AND ts >= $2 AND ts <= $3${scope.sql}
       ORDER BY ts DESC`,
      [fingerprint, query.fromMs, query.toMs, ...scope.params]
    );

    if (query.projectId && occRes.rows.length === 0) return null;

    const users = new Set<string>();
    const sessions = new Set<string>();
    const trendMap = new Map<string, number>();

    for (const row of occRes.rows) {
      const uid = row.user_id ?? row.visitor_id;
      if (uid) users.add(uid);
      if (row.session_id) sessions.add(row.session_id);
      const day = utcDayKey(Number(row.ts));
      trendMap.set(day, (trendMap.get(day) ?? 0) + 1);
    }

    const trend: DailyTrendPoint[] = [...trendMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count }));

    const recentEvents = occRes.rows
      .slice(0, 20)
      .map((r) => parseErrorEvent(r.event_json))
      .filter((e): e is ErrorEvent => e !== null);

    const latest = occRes.rows[0];
    const oldest = occRes.rows[occRes.rows.length - 1];

    return {
      fingerprint: groupRow.fingerprint,
      errorName: groupRow.error_name,
      message: groupRow.message,
      source: groupRow.source,
      count: occRes.rows.length,
      affectedUsers: users.size,
      affectedSessions: sessions.size,
      firstSeenMs: oldest ? Number(oldest.ts) : 0,
      lastSeenMs: latest ? Number(latest.ts) : 0,
      sampleRoute: latest?.route ?? null,
      sampleTraceId: latest?.trace_id ?? null,
      sampleEvent: parseErrorEvent(latest?.event_json),
      trend,
      recentEvents
    };
  }

  async getPageMetrics(query: TimeRangeQuery): Promise<PageMetric[]> {
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 3);
    const params = [query.fromMs, query.toMs, ...scope.params];

    const [pageRes, vitalRes] = await Promise.all([
      this.pool.query<{
        path: string;
        action: string | null;
        duration_ms: number | null;
        session_id: string | null;
      }>(
        `SELECT path, action, duration_ms, session_id
         FROM events
         WHERE type = 'page' AND ts >= $1 AND ts <= $2${scope.sql}`,
        params
      ),
      this.pool.query<{ path: string; metric: string | null; value: number | null }>(
        `SELECT path, metric, value
         FROM events
         WHERE type = 'vital' AND ts >= $1 AND ts <= $2${scope.sql}`,
        params
      )
    ]);

    const viewsPerSession = new Map<string, number>();
    for (const r of pageRes.rows) {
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

    for (const r of pageRes.rows) {
      const b = getBucket(r.path);
      if (r.action === "view") {
        b.views += 1;
        if (r.session_id) {
          b.sessions.add(r.session_id);
          if ((viewsPerSession.get(r.session_id) ?? 0) === 1) b.bouncedSessions.add(r.session_id);
        }
      } else if (r.action === "exit") {
        b.exits += 1;
      }
      if (r.duration_ms !== null && Number.isFinite(Number(r.duration_ms))) {
        b.durations.push(Number(r.duration_ms));
      }
    }

    for (const v of vitalRes.rows) {
      if (v.value === null) continue;
      const b = getBucket(v.path);
      const val = Number(v.value);
      if (v.metric === "LCP") b.lcp.push(val);
      if (v.metric === "INP") b.inp.push(val);
      if (v.metric === "CLS") b.cls.push(val);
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

  private async loadVisitorDayActivity(query: {
    projectId?: string | undefined;
    service?: string | undefined;
  }): Promise<{
    firstDayByVisitor: Map<string, number>;
    activeDaysByVisitor: Map<string, Set<number>>;
  }> {
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 1);
    const res = await this.pool.query<{ visitor_id: string; day_idx: string }>(
      `SELECT DISTINCT visitor_id, FLOOR(ts / ${MS_PER_DAY})::bigint AS day_idx
       FROM events
       WHERE visitor_id IS NOT NULL${scope.sql}`,
      scope.params
    );

    const firstDayByVisitor = new Map<string, number>();
    const activeDaysByVisitor = new Map<string, Set<number>>();
    for (const r of res.rows) {
      const day = Number(r.day_idx);
      const prev = firstDayByVisitor.get(r.visitor_id);
      if (prev === undefined || day < prev) firstDayByVisitor.set(r.visitor_id, day);
      const set = activeDaysByVisitor.get(r.visitor_id);
      if (set) set.add(day);
      else activeDaysByVisitor.set(r.visitor_id, new Set([day]));
    }
    return { firstDayByVisitor, activeDaysByVisitor };
  }

  async getRetentionCohorts(query: TimeRangeQuery, offsets?: number[]): Promise<RetentionCohort[]> {
    const { firstDayByVisitor, activeDaysByVisitor } = await this.loadVisitorDayActivity(query);
    return computeRetentionCohorts({
      firstDayByVisitor,
      activeDaysByVisitor,
      fromDay: utcDayIndex(query.fromMs),
      referenceDay: utcDayIndex(query.toMs),
      ...(offsets ? { offsets } : {})
    });
  }

  async getImpactCorrelation(query: TimeRangeQuery): Promise<ImpactCorrelationBucket[]> {
    await this.ensureSchema();
    const scope = this.buildScopeClause(query, 3);
    const [{ activeDaysByVisitor }, res] = await Promise.all([
      this.loadVisitorDayActivity(query),
      this.pool.query<{
        visitor_id: string;
        day_idx: string;
        max_latency_ms: number | null;
        error_count: string;
      }>(
        `SELECT
           visitor_id,
           FLOOR(ts / ${MS_PER_DAY})::bigint AS day_idx,
           MAX(CASE WHEN type = 'span' THEN duration_ms END) AS max_latency_ms,
           SUM(CASE WHEN type = 'error' OR (type = 'span' AND (status = 'error' OR http_status >= 500)) THEN 1 ELSE 0 END) AS error_count
         FROM events
         WHERE visitor_id IS NOT NULL AND ts >= $1 AND ts <= $2${scope.sql}
         GROUP BY visitor_id, day_idx`,
        [query.fromMs, query.toMs, ...scope.params]
      )
    ]);

    const observations: VisitorDayObservation[] = res.rows.map((r) => ({
      visitorId: r.visitor_id,
      dayIndex: Number(r.day_idx),
      maxLatencyMs: r.max_latency_ms !== null ? Number(r.max_latency_ms) : null,
      errorCount: Number(r.error_count ?? 0)
    }));

    return computeImpactCorrelation(observations, activeDaysByVisitor, utcDayIndex(query.toMs));
  }

  async pruneOlderThan(cutoffMs: number): Promise<PruneResult> {
    return this.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        const delOcc = await client.query("DELETE FROM error_occurrences WHERE ts < $1", [
          cutoffMs
        ]);
        const delSpans = await client.query("DELETE FROM spans WHERE ts < $1", [cutoffMs]);
        const delEvents = await client.query("DELETE FROM events WHERE ts < $1", [cutoffMs]);
        const delGroups = await client.query(
          `DELETE FROM error_groups
           WHERE fingerprint NOT IN (SELECT DISTINCT fingerprint FROM error_occurrences)`
        );
        await client.query("COMMIT");
        return {
          deletedEvents: delEvents.rowCount ?? 0,
          deletedSpans: delSpans.rowCount ?? 0,
          deletedErrorOccurrences: delOcc.rowCount ?? 0,
          deletedErrorGroups: delGroups.rowCount ?? 0
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    });
  }

  async createUser(input: {
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<UserRecord> {
    await this.ensureSchema();
    const id = `usr_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const createdAtMs = Date.now();
    await this.pool.query(
      `INSERT INTO users (id, email, name, password_hash, created_at_ms) VALUES ($1,$2,$3,$4,$5)`,
      [id, email, name, input.passwordHash, createdAtMs]
    );
    return { id, email, name, createdAtMs };
  }

  async findUserByEmail(email: string): Promise<UserWithPassword | null> {
    await this.ensureSchema();
    const res = await this.pool.query<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
      created_at_ms: string;
    }>(`SELECT id, email, name, password_hash, created_at_ms FROM users WHERE email = $1`, [
      email.trim().toLowerCase()
    ]);
    const row = res.rows[0];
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
    await this.ensureSchema();
    const res = await this.pool.query<{
      id: string;
      email: string;
      name: string;
      created_at_ms: string;
    }>(`SELECT id, email, name, created_at_ms FROM users WHERE id = $1`, [userId]);
    const row = res.rows[0];
    if (!row) return null;
    return { id: row.id, email: row.email, name: row.name, createdAtMs: Number(row.created_at_ms) };
  }

  async createAuthSession(input: {
    tokenHash: string;
    userId: string;
    expiresAtMs: number;
  }): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO auth_sessions (token_hash, user_id, created_at_ms, expires_at_ms) VALUES ($1,$2,$3,$4)`,
      [input.tokenHash, input.userId, Date.now(), input.expiresAtMs]
    );
  }

  async findUserBySessionTokenHash(
    tokenHash: string,
    nowMs = Date.now()
  ): Promise<UserRecord | null> {
    await this.ensureSchema();
    const res = await this.pool.query<{
      id: string;
      email: string;
      name: string;
      created_at_ms: string;
      expires_at_ms: string;
    }>(
      `SELECT u.id, u.email, u.name, u.created_at_ms, s.expires_at_ms
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return null;
    if (Number(row.expires_at_ms) <= nowMs) {
      await this.deleteAuthSession(tokenHash);
      return null;
    }
    return { id: row.id, email: row.email, name: row.name, createdAtMs: Number(row.created_at_ms) };
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    await this.ensureSchema();
    await this.pool.query("DELETE FROM auth_sessions WHERE token_hash = $1", [tokenHash]);
  }

  async pruneExpiredSessions(nowMs = Date.now()): Promise<number> {
    await this.ensureSchema();
    const res = await this.pool.query("DELETE FROM auth_sessions WHERE expires_at_ms <= $1", [
      nowMs
    ]);
    return res.rowCount ?? 0;
  }

  async createProject(input: {
    ownerId: string;
    name: string;
    slug: string;
    keyHash: string;
    keyPrefix: string;
    allowedOrigins: string[];
  }): Promise<ProjectRecord> {
    await this.ensureSchema();
    const id = `prj_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const createdAtMs = Date.now();
    await this.pool.query(
      `INSERT INTO projects (
        id, owner_id, name, slug, key_prefix, key_hash, allowed_origins_json, created_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
      [
        id,
        input.ownerId,
        input.name.trim(),
        input.slug,
        input.keyPrefix,
        input.keyHash,
        JSON.stringify(input.allowedOrigins),
        createdAtMs
      ]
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
    await this.ensureSchema();
    const res = await this.pool.query<RawPgProjectRow>(
      `SELECT * FROM projects WHERE owner_id = $1 ORDER BY COALESCE(last_event_at_ms, created_at_ms) DESC`,
      [ownerId]
    );
    return res.rows.map(mapPgProjectRow);
  }

  async findProjectById(projectId: string): Promise<ProjectRecord | null> {
    await this.ensureSchema();
    const res = await this.pool.query<RawPgProjectRow>("SELECT * FROM projects WHERE id = $1", [
      projectId
    ]);
    return res.rows[0] ? mapPgProjectRow(res.rows[0]) : null;
  }

  async findProjectByIdForOwner(projectId: string, ownerId: string): Promise<ProjectRecord | null> {
    await this.ensureSchema();
    const res = await this.pool.query<RawPgProjectRow>(
      "SELECT * FROM projects WHERE id = $1 AND owner_id = $2",
      [projectId, ownerId]
    );
    return res.rows[0] ? mapPgProjectRow(res.rows[0]) : null;
  }

  async findProjectByKeyHash(keyHash: string): Promise<ProjectRecord | null> {
    await this.ensureSchema();
    const res = await this.pool.query<RawPgProjectRow>(
      "SELECT * FROM projects WHERE key_hash = $1",
      [keyHash]
    );
    return res.rows[0] ? mapPgProjectRow(res.rows[0]) : null;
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
      updates.alertEnabled !== undefined ? updates.alertEnabled : existing.alertEnabled;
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

    await this.pool.query(
      `UPDATE projects SET
         name = $1,
         allowed_origins_json = $2::jsonb,
         alert_enabled = $3,
         alert_webhook_url = $4,
         alert_error_rate_threshold = $5,
         alert_p95_threshold_ms = $6
       WHERE id = $7 AND owner_id = $8`,
      [
        nextName,
        JSON.stringify(nextOrigins),
        nextAlertEnabled,
        nextWebhook,
        nextErrThreshold,
        nextP95Threshold,
        projectId,
        ownerId
      ]
    );
    return this.findProjectByIdForOwner(projectId, ownerId);
  }

  async markProjectAlertSent(projectId: string, tsMs = Date.now()): Promise<void> {
    await this.ensureSchema();
    await this.pool.query("UPDATE projects SET last_alert_at_ms = $1 WHERE id = $2", [
      tsMs,
      projectId
    ]);
  }

  async rotateProjectKey(
    projectId: string,
    ownerId: string,
    keyHash: string,
    keyPrefix: string
  ): Promise<ProjectRecord | null> {
    await this.ensureSchema();
    const res = await this.pool.query(
      "UPDATE projects SET key_hash = $1, key_prefix = $2 WHERE id = $3 AND owner_id = $4",
      [keyHash, keyPrefix, projectId, ownerId]
    );
    if ((res.rowCount ?? 0) === 0) return null;
    return this.findProjectByIdForOwner(projectId, ownerId);
  }

  async deleteProject(projectId: string, ownerId: string): Promise<boolean> {
    const existing = await this.findProjectByIdForOwner(projectId, ownerId);
    if (!existing) return false;
    return this.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("DELETE FROM error_occurrences WHERE project_id = $1", [projectId]);
        await client.query("DELETE FROM spans WHERE project_id = $1", [projectId]);
        await client.query("DELETE FROM events WHERE project_id = $1", [projectId]);
        await client.query(
          `DELETE FROM error_groups
           WHERE fingerprint NOT IN (SELECT DISTINCT fingerprint FROM error_occurrences)`
        );
        await client.query("DELETE FROM projects WHERE id = $1 AND owner_id = $2", [
          projectId,
          ownerId
        ]);
        await client.query("COMMIT");
        return true;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    });
  }

  async recordProjectHeartbeat(
    projectId: string,
    input: { tsMs: number; hasServer: boolean; hasBrowser: boolean }
  ): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `UPDATE projects SET
         last_event_at_ms = GREATEST(COALESCE(last_event_at_ms, 0), $1),
         last_server_event_at_ms = CASE
           WHEN $2 THEN GREATEST(COALESCE(last_server_event_at_ms, 0), $1)
           ELSE last_server_event_at_ms
         END,
         last_browser_event_at_ms = CASE
           WHEN $3 THEN GREATEST(COALESCE(last_browser_event_at_ms, 0), $1)
           ELSE last_browser_event_at_ms
         END
       WHERE id = $4`,
      [input.tsMs, input.hasServer, input.hasBrowser, projectId]
    );
  }

  async recordProjectError(
    projectId: string,
    input: { status: number; message: string; tsMs?: number }
  ): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `UPDATE projects SET last_error_at_ms = $1, last_error_status = $2, last_error_message = $3 WHERE id = $4`,
      [input.tsMs ?? Date.now(), input.status, input.message.slice(0, 240), projectId]
    );
  }

  async getProjectConnectionStatus(
    projectId: string,
    nowMs = Date.now()
  ): Promise<ProjectConnectionStatus> {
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

    const res = await this.pool.query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM events WHERE project_id = $1",
      [projectId]
    );
    const totalEvents = Number(res.rows[0]?.count ?? 0);
    const last = project.lastEventAtMs;
    let state: ProjectConnectionState = "waiting";
    if (last !== null) state = nowMs - last <= CONNECTED_WINDOW_MS ? "connected" : "idle";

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
    await this.ensureSchema();
    const res = await this.pool.query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM events WHERE project_id IS NULL"
    );
    return Number(res.rows[0]?.count ?? 0);
  }

  async assignLegacyEventsToProject(projectId: string, services?: string[]): Promise<number> {
    const filter = Boolean(services && services.length > 0);
    const whereClause = filter
      ? "project_id IS NULL AND service = ANY($2::text[])"
      : "project_id IS NULL";
    const params: unknown[] = filter ? [projectId, services] : [projectId];

    const updated = await this.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        const evRes = await client.query(
          `UPDATE events SET project_id = $1 WHERE ${whereClause}`,
          params
        );
        await client.query(`UPDATE spans SET project_id = $1 WHERE ${whereClause}`, params);
        await client.query(
          `UPDATE error_occurrences SET project_id = $1 WHERE ${whereClause}`,
          params
        );
        const statsRes = await client.query<{
          max_ts: string | null;
          max_srv: string | null;
          max_web: string | null;
        }>(
          `SELECT
             MAX(ts) AS max_ts,
             MAX(CASE WHEN type = 'span' OR (type = 'error' AND payload_json->>'source' = 'server') THEN ts END) AS max_srv,
             MAX(CASE WHEN type IN ('page', 'vital') THEN ts END) AS max_web
           FROM events WHERE project_id = $1`,
          [projectId]
        );
        const stats = statsRes.rows[0];
        if (stats?.max_ts) {
          await client.query(
            `UPDATE projects SET
               last_event_at_ms = GREATEST(COALESCE(last_event_at_ms, 0), $1),
               last_server_event_at_ms = CASE WHEN $2 THEN GREATEST(COALESCE(last_server_event_at_ms, 0), $1) ELSE last_server_event_at_ms END,
               last_browser_event_at_ms = CASE WHEN $3 THEN GREATEST(COALESCE(last_browser_event_at_ms, 0), $1) ELSE last_browser_event_at_ms END
             WHERE id = $4`,
            [Number(stats.max_ts), stats.max_srv !== null, stats.max_web !== null, projectId]
          );
        }
        await client.query("COMMIT");
        return evRes.rowCount ?? 0;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    });

    return updated;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
