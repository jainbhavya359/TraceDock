/**
 * @tracedock-dev/dashboard — Storage repository interface (`TelemetryStore`).
 *
 * All ingestion handlers, query endpoints, auth flows, and UI server components
 * talk only to `TelemetryStore`. `SqliteTelemetryStore` provides zero-setup
 * local persistence via Node 22's built-in `node:sqlite`.
 */
import type { ErrorEvent, ErrorSource, SpanKind, SpanStatus, TelemetryEvent } from "@tracedock-dev/core";

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  createdAtMs: number;
}

export interface UserWithPassword extends UserRecord {
  passwordHash: string;
}

export interface AuthSessionRecord {
  tokenHash: string;
  userId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export type ProjectConnectionState = "connected" | "idle" | "waiting";

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  keyPrefix: string;
  keyHash: string;
  allowedOrigins: string[];
  createdAtMs: number;
  lastEventAtMs: number | null;
  lastServerEventAtMs: number | null;
  lastBrowserEventAtMs: number | null;
  lastErrorAtMs: number | null;
  lastErrorStatus: number | null;
  lastErrorMessage: string | null;
  alertEnabled: boolean;
  alertWebhookUrl: string | null;
  alertErrorRateThreshold: number;
  alertP95ThresholdMs: number;
  lastAlertAtMs: number | null;
}

export interface ProjectAlertSettings {
  alertEnabled: boolean;
  alertWebhookUrl: string | null;
  alertErrorRateThreshold: number;
  alertP95ThresholdMs: number;
  lastAlertAtMs: number | null;
}

export interface ProjectConnectionError {
  status: number;
  message: string;
  atMs: number;
}

export interface ProjectConnectionStatus {
  state: ProjectConnectionState;
  lastEventAtMs: number | null;
  lastServerEventAtMs: number | null;
  lastBrowserEventAtMs: number | null;
  serverConnected: boolean;
  browserConnected: boolean;
  totalEvents: number;
  lastError: ProjectConnectionError | null;
}

export interface ProjectSummary extends ProjectRecord {
  connection: ProjectConnectionStatus;
  overview: {
    totalRequests: number;
    errorRate: number;
    p95LatencyMs: number;
    errorCount: number;
    pageViews: number;
  };
}

export interface TimeRangeQuery {
  fromMs: number;
  toMs: number;
  service?: string | undefined;
  projectId?: string | undefined;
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
  projectId: string | null;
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
  // Telemetry ingestion & queries
  insertEvents(events: TelemetryEvent[], projectId?: string | null): number;
  getServices(projectId?: string): string[];
  getOverview(query: TimeRangeQuery): OverviewMetrics;
  getRouteMetrics(query: TimeRangeQuery): RouteMetric[];
  getRecentTraces(query: RecentTracesQuery): RecentTraceSummary[];
  getTrace(traceId: string, projectId?: string): TraceWaterfall | null;
  getErrorGroups(query: ErrorGroupsQuery): ErrorGroupSummary[];
  getErrorGroupDetail(fingerprint: string, query: TimeRangeQuery): ErrorGroupDetail | null;
  getPageMetrics(query: TimeRangeQuery): PageMetric[];
  getRetentionCohorts(query: TimeRangeQuery, offsets?: number[]): RetentionCohort[];
  getImpactCorrelation(query: TimeRangeQuery): ImpactCorrelationBucket[];
  pruneOlderThan(cutoffMs: number): PruneResult;

  // Users & sessions
  createUser(input: { email: string; name: string; passwordHash: string }): UserRecord;
  findUserByEmail(email: string): UserWithPassword | null;
  findUserById(userId: string): UserRecord | null;
  createAuthSession(input: { tokenHash: string; userId: string; expiresAtMs: number }): void;
  findUserBySessionTokenHash(tokenHash: string, nowMs?: number): UserRecord | null;
  deleteAuthSession(tokenHash: string): void;
  pruneExpiredSessions(nowMs?: number): number;

  // Projects & per-project keys
  createProject(input: {
    ownerId: string;
    name: string;
    slug: string;
    keyHash: string;
    keyPrefix: string;
    allowedOrigins: string[];
  }): ProjectRecord;
  listProjectsByOwner(ownerId: string): ProjectRecord[];
  findProjectById(projectId: string): ProjectRecord | null;
  findProjectByIdForOwner(projectId: string, ownerId: string): ProjectRecord | null;
  findProjectByKeyHash(keyHash: string): ProjectRecord | null;
  updateProject(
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
  ): ProjectRecord | null;
  markProjectAlertSent(projectId: string, tsMs?: number): void;
  rotateProjectKey(
    projectId: string,
    ownerId: string,
    keyHash: string,
    keyPrefix: string
  ): ProjectRecord | null;
  deleteProject(projectId: string, ownerId: string): boolean;
  recordProjectHeartbeat(
    projectId: string,
    input: { tsMs: number; hasServer: boolean; hasBrowser: boolean }
  ): void;
  recordProjectError(
    projectId: string,
    input: { status: number; message: string; tsMs?: number }
  ): void;
  getProjectConnectionStatus(projectId: string, nowMs?: number): ProjectConnectionStatus;
  getLegacyEventCount(): number;
  assignLegacyEventsToProject(projectId: string, services?: string[]): number;

  close(): void;
}
