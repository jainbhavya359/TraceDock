-- TraceDock — Production PostgreSQL Schema
-- Matches the exact 7-table relational contract in `TelemetryStore`.
-- Swap SqliteTelemetryStore -> a PostgresTelemetryStore adapter in
-- `apps/dashboard/src/lib/runtime.ts` (making store calls async) with zero
-- changes required to SDKs or UI components.

CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL, -- salted scrypt (`<salt>:<derivedHex>`)
  created_at_ms   BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash      TEXT PRIMARY KEY, -- SHA-256 digest of opaque cookie token
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at_ms   BIGINT NOT NULL,
  expires_at_ms   BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions (expires_at_ms);

CREATE TABLE IF NOT EXISTS projects (
  id                       TEXT PRIMARY KEY,
  owner_id                 TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name                     TEXT NOT NULL,
  slug                     TEXT NOT NULL,
  key_prefix               TEXT NOT NULL,
  key_hash                 TEXT NOT NULL UNIQUE, -- SHA-256 digest of `td_prj_...`
  allowed_origins_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at_ms            BIGINT NOT NULL,
  last_event_at_ms         BIGINT,
  last_server_event_at_ms  BIGINT,
  last_browser_event_at_ms BIGINT,
  last_error_at_ms         BIGINT,
  last_error_status        INTEGER,
  last_error_message       TEXT,
  alert_enabled            BOOLEAN NOT NULL DEFAULT FALSE,
  alert_webhook_url        TEXT,
  alert_error_rate_threshold DOUBLE PRECISION NOT NULL DEFAULT 5,
  alert_p95_threshold_ms   DOUBLE PRECISION NOT NULL DEFAULT 1000,
  last_alert_at_ms         BIGINT
);

CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects (owner_id);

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

-- Native exact percentile example (matches Hyndman-Fan Type 7 in stats.ts):
-- SELECT
--   route,
--   percentile_cont(0.50) WITHIN GROUP (ORDER BY duration_ms) AS p50,
--   percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95,
--   percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms) AS p99
-- FROM spans
-- WHERE project_id = $1 AND kind = 'http' AND ts BETWEEN $2 AND $3
-- GROUP BY route;
