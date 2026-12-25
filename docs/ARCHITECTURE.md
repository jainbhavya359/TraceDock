# Architecture & Math Reference

## 1. End-to-End Correlation Protocol

Every event conforms to the canonical v1 envelope in [`packages/core/src/schema.ts`](../packages/core/src/schema.ts).

| Header | Purpose | Format |
|---|---|---|
| `traceparent` | Standard W3C trace propagation | `00-<32-hex trace_id>-<16-hex span_id>-<00\|01>` |
| `x-trace-id` | Fallback/debug trace correlation | 32-hex lowercase |
| `x-session-id` | Ties API spans & browser events to one session | Bounded safe token (`30m` idle rollover) |
| `x-visitor-id` | Anonymous repeat-visit identity for cohorts | Persistent `localStorage` ID |

Priority on arrival: valid `traceparent` → valid `x-trace-id` → newly generated `trace_id`.

## 2. Exact Math Guarantees

All aggregations live in pure helpers inside [`apps/dashboard/src/lib/storage/stats.ts`](../apps/dashboard/src/lib/storage/stats.ts):

- **Percentiles (`p50` / `p95` / `p99` / Web Vitals `p75`):** Computed over raw duration/vital arrays using linear interpolation (Hyndman-Fan Type 7, matching PostgreSQL `PERCENTILE_CONT`). Never averages pre-averaged buckets.
- **Retention Cohorts:**
  - A visitor belongs to cohort UTC day `D` **only** on their *earliest ever* observed day in stored history (returning visitors from earlier weeks are never misclassified as new).
  - Day `N` return rate = `(cohort D visitors active on day D + N) / cohortSize`, always displayed alongside sample size `n`.
  - Offsets where `D + N > referenceDay` are omitted (`—`) so incomplete future windows never appear as `0%`.
- **Impact Correlation:** Compares repeat-visit rate (`active on any day > d`) across worst-request latency buckets (`<200ms`, `200–500ms`, `500–1000ms`, `1000ms+`) and error exposure (`0 errors` vs `1+ errors`). Visitors on the final day (`d === referenceDay`) are excluded so they cannot skew buckets toward `0%`.

## 3. Storage Layer & Swapping Backends

`SqliteTelemetryStore` uses Node 22's built-in `node:sqlite` (`DatabaseSync`) with WAL mode and 4 indexed tables (`events`, `spans`, `error_groups`, `error_occurrences`).

To migrate to **PostgreSQL**, **ClickHouse**, or **MongoDB**:
1. Implement the `TelemetryStore` interface in [`apps/dashboard/src/lib/storage/types.ts`](../apps/dashboard/src/lib/storage/types.ts).
2. Swap the constructor inside [`apps/dashboard/src/lib/runtime.ts`](../apps/dashboard/src/lib/runtime.ts).
3. Zero changes are needed in SDKs, API route handlers, or dashboard UI components.

| Backend | Best For | Key Trade-off |
|---|---|---|
| **SQLite (`node:sqlite`)** | Local-first dev, demos, single-node apps | Single writer file; experimental flag in Node 22 |
| **PostgreSQL** | Multi-instance SaaS (`1M–50M` rows) | Needs managed DB; native `PERCENTILE_CONT` & partitioning |
| **ClickHouse** | High-volume OLAP (`50M+` rows/day) | Best compression & `quantile(0.95)`; heavier ops overhead |
| **MongoDB** | Teams already running Atlas | Native TTL indexes; clunkier cohort/percentile queries |

## 4. Retention / TTL Cleanup

Schedule `store.pruneOlderThan(Date.now() - retentionDays * 86_400_000)` daily (cron or worker). It atomically deletes expired `error_occurrences`, `spans`, `events`, and orphaned `error_groups`.

## 5. Self-Hosting Checklist

- Set `TRACEDOCK_DB_PATH` to a persistent volume.
- Set strong random values for `TRACEDOCK_PUBLIC_INGEST_KEY`, `TRACEDOCK_SERVER_INGEST_KEY`, and `TRACEDOCK_READ_KEY`.
- Configure `TRACEDOCK_ALLOWED_ORIGINS` strictly to your production frontend origin(s).
- Put the dashboard behind HTTPS / reverse-proxy auth (VPN, SSO, or basic auth) for internal team access.
- Tune `TRACEDOCK_RATE_LIMIT_PER_MIN`, `TRACEDOCK_MAX_BATCH_BYTES`, and `TRACEDOCK_RETENTION_DAYS` for expected traffic.
