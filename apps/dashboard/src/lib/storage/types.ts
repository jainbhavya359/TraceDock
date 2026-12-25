/**
 * @tracedock/dashboard — Storage repository interface (`TelemetryStore`).
 *
 * Why a repository interface:
 * All ingestion handlers, query endpoints, and UI server components talk only
 * to `TelemetryStore`. Phase 4 ships `SqliteTelemetryStore` (zero-setup local
 * SQLite via Node 22's built-in `node:sqlite`), while upgrading later to
 * PostgreSQL, ClickHouse, or MongoDB requires only implementing this contract.
 */
import type { ErrorEvent, ErrorSource, SpanKind, SpanStatus, TelemetryEvent } from "@tracedock/core";

export interface TimeRangeQuery {
  fromMs: number;
  toMs: number;
  service?: string | undefined;
}

export interface RecentTracesQuery extends TimeRangeQuery {
  route?: string | undefined;
  onlyErrors?: boolean | undefined;
  limit?: number | undefined;
}

export interface ErrorGroupsQuery extends TimeRangeQuery {
  source?: ErrorSource | undefined;
  limit?: number | undefined;
}

export interface OverviewMetrics {
  totalRequests: number;
  errorCount: number;
  errorRate: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  activeSessions: number;
  uniqueVisitors: number;
  d1RetentionRate: number | null;
  d1CohortSize: number;
  d7RetentionRate: number | null;
  d7CohortSize: number;
}

export interface SlowSpanContributor {
  name: string;
  kind: SpanKind;
  avgDurationMs: number;
  sharePercent: number;
}

export interface RouteMetric {
  method: string;
  route: string;
  count: number;
  errorCount: number;
  error4xx: number;
  error5xx: number;
  errorRate: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  topSlowSpan: SlowSpanContributor | null;
}

export interface TraceSpanNode {
  eventId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  kind: SpanKind;
  startMs: number;
  durationMs: number;
  offsetMs: number;
  status: SpanStatus;
  httpMethod: string | null;
  route: string | null;
  httpStatus: number | null;
  dbSystem: string | null;
  dbCollection: string | null;
  dbOperation: string | null;
  externalHost: string | null;
  errorMessage: string | null;
  fingerprint: string | null;
}

export interface TraceWaterfall {
  traceId: string;
  service: string;
  startedAtMs: number;
  totalDurationMs: number;
  status: SpanStatus;
  spans: TraceSpanNode[];
}

export interface RecentTraceSummary {
  traceId: string;
  service: string;
  method: string | null;
  route: string | null;
  status: SpanStatus;
  httpStatus: number | null;
  durationMs: number;
  spanCount: number;
  startedAtMs: number;
}

export interface ErrorGroupSummary {
  fingerprint: string;
  errorName: string;
  message: string;
  source: ErrorSource;
  count: number;
  affectedUsers: number;
  affectedSessions: number;
  firstSeenMs: number;
  lastSeenMs: number;
  sampleRoute: string | null;
  sampleTraceId: string | null;
  sampleEvent: ErrorEvent | null;
}

export interface DailyTrendPoint {
  date: string;
  count: number;
}

export interface ErrorGroupDetail extends ErrorGroupSummary {
  trend: DailyTrendPoint[];
  recentEvents: ErrorEvent[];
}

export interface PageMetric {
  path: string;
  views: number;
  exits: number;
  bounceRate: number;
  avgDurationMs: number;
  p95DurationMs: number;
  lcpP75: number | null;
  inpP75: number | null;
  clsP75: number | null;
}

export interface RetentionDayPoint {
  returned: number;
  rate: number;
}

export interface RetentionCohort {
  cohortDate: string;
  cohortSize: number;
  /** Keyed by day offset (e.g., 0, 1, 3, 7, 14, 30). Future offsets are omitted. */
  dayReturns: Record<number, RetentionDayPoint>;
}

export interface ImpactCorrelationBucket {
  category: "latency" | "errors";
  bucket: string;
  visitors: number;
  returnedVisitors: number;
  returnRate: number;
}

export interface PruneResult {
  deletedEvents: number;
  deletedSpans: number;
  deletedErrorOccurrences: number;
  deletedErrorGroups: number;
}

export interface TelemetryStore {
  insertEvents(events: TelemetryEvent[]): number;
  getServices(): string[];
  getOverview(query: TimeRangeQuery): OverviewMetrics;
  getRouteMetrics(query: TimeRangeQuery): RouteMetric[];
  getRecentTraces(query: RecentTracesQuery): RecentTraceSummary[];
  getTrace(traceId: string): TraceWaterfall | null;
  getErrorGroups(query: ErrorGroupsQuery): ErrorGroupSummary[];
  getErrorGroupDetail(fingerprint: string, query: TimeRangeQuery): ErrorGroupDetail | null;
  getPageMetrics(query: TimeRangeQuery): PageMetric[];
  getRetentionCohorts(query: TimeRangeQuery, offsets?: number[]): RetentionCohort[];
  getImpactCorrelation(query: TimeRangeQuery): ImpactCorrelationBucket[];
  pruneOlderThan(cutoffMs: number): PruneResult;
  close(): void;
}
