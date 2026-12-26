/**
 * @tracedock-dev/dashboard — Pure insight & interpretation helpers.
 *
 * Turns raw telemetry aggregates into plain-English verdicts, prioritized
 * investigation items, bottleneck explanations, and Web Vital ratings so the
 * dashboard helps users *understand* what happened rather than dumping numbers.
 */
import type { SpanKind } from "@tracedock-dev/core";
import type {
  ErrorGroupSummary,
  ImpactCorrelationBucket,
  OverviewMetrics,
  PageMetric,
  RouteMetric,
  TraceWaterfall
} from "./storage/types";
import { formatMs, formatPercent } from "./params";

export type HealthTone = "good" | "warn" | "danger" | "empty";

export interface HealthBriefing {
  status: "HEALTHY" | "WATCH" | "DEGRADED" | "NO DATA";
  tone: HealthTone;
  headline: string;
  summary: string;
}

export interface PriorityAction {
  id: string;
  severity: "critical" | "warning" | "info";
  category: string;
  title: string;
  whyItMatters: string;
  metricBadge: string;
  href: string;
  cta: string;
}

export interface ImpactDeltaSummary {
  headline: string;
  detail: string;
  deltaPoints: number | null;
  tone: "good" | "warn" | "danger" | "neutral";
  sampleSize: number;
}

export interface LatencyVerdict {
  label: "Fast" | "Acceptable" | "Slow" | "Critical";
  tone: "good" | "info" | "warn" | "danger";
}

export interface VitalRating {
  label: "Good" | "Needs work" | "Poor" | "—";
  tone: "good" | "warn" | "danger" | "neutral";
}

export function classifyLatency(p95Ms: number): LatencyVerdict {
  if (p95Ms < 200) return { label: "Fast", tone: "good" };
  if (p95Ms < 500) return { label: "Acceptable", tone: "info" };
  if (p95Ms < 1000) return { label: "Slow", tone: "warn" };
  return { label: "Critical", tone: "danger" };
}

export function rateCoreVital(
  metric: "LCP" | "INP" | "CLS",
  value: number | null
): VitalRating {
  if (value === null || !Number.isFinite(value)) {
    return { label: "—", tone: "neutral" };
  }
  if (metric === "LCP") {
    if (value <= 2500) return { label: "Good", tone: "good" };
    if (value <= 4000) return { label: "Needs work", tone: "warn" };
    return { label: "Poor", tone: "danger" };
  }
  if (metric === "INP") {
    if (value <= 200) return { label: "Good", tone: "good" };
    if (value <= 500) return { label: "Needs work", tone: "warn" };
    return { label: "Poor", tone: "danger" };
  }
  if (value <= 0.1) return { label: "Good", tone: "good" };
  if (value <= 0.25) return { label: "Needs work", tone: "warn" };
  return { label: "Poor", tone: "danger" };
}

export function buildHealthBriefing(
  overview: OverviewMetrics,
  routes: RouteMetric[],
  errors: ErrorGroupSummary[]
): HealthBriefing {
  if (overview.totalRequests === 0 && errors.length === 0) {
    return {
      status: "NO DATA",
      tone: "empty",
      headline: "Waiting for your first telemetry batch.",
      summary:
        "No requests or error events were recorded in this time window. Seed local sample data or point an SDK at POST /api/v1/ingest to start diagnosing."
    };
  }

  const slowestRoute = routes[0];
  const topError = errors[0];
  const isCritical = overview.errorRate >= 5 || overview.p95LatencyMs >= 1000;
  const isWatch = overview.errorRate >= 1 || overview.p95LatencyMs >= 450;

  if (isCritical) {
    const parts: string[] = [];
    if (overview.errorRate >= 5) {
      parts.push(
        `${formatPercent(overview.errorRate)} of requests are failing (${overview.errorCount} errors)`
      );
    }
    if (overview.p95LatencyMs >= 1000) {
      parts.push(`p95 latency has reached ${formatMs(overview.p95LatencyMs)}`);
    }

    const cause =
      topError && overview.errorRate >= 5
        ? ` Top culprit: ${topError.errorName} (${topError.count} events, ${topError.affectedUsers} users affected).`
        : slowestRoute?.topSlowSpan
          ? ` Primary drag: ${slowestRoute.topSlowSpan.name} inside ${slowestRoute.method} ${slowestRoute.route}.`
          : slowestRoute
            ? ` Slowest endpoint: ${slowestRoute.method} ${slowestRoute.route} (${formatMs(slowestRoute.p95Ms)} p95).`
            : "";

    return {
      status: "DEGRADED",
      tone: "danger",
      headline: "System reliability needs immediate attention.",
      summary: `${parts.join(" and ")}.${cause}`
    };
  }

  if (isWatch) {
    const headline =
      overview.p95LatencyMs >= 450 && overview.errorRate < 1
        ? "Requests succeed, but tail latency is slowing down."
        : "Mostly stable, with a few localized hotspots to check.";

    const driver = slowestRoute?.topSlowSpan
      ? ` ${slowestRoute.method} ${slowestRoute.route} spends ~${slowestRoute.topSlowSpan.sharePercent}% of time in ${slowestRoute.topSlowSpan.name}.`
      : slowestRoute
        ? ` Slowest route is ${slowestRoute.method} ${slowestRoute.route} at ${formatMs(slowestRoute.p95Ms)} p95.`
        : "";

    const errClause = topError
      ? ` Most frequent error is ${topError.errorName} (${topError.count} occurrences).`
      : "";

    return {
      status: "WATCH",
      tone: "warn",
      headline,
      summary: `${formatPercent(100 - overview.errorRate)} of ${overview.totalRequests.toLocaleString()} requests succeeded.${driver}${errClause}`
    };
  }

  return {
    status: "HEALTHY",
    tone: "good",
    headline: "All core signals are operating within healthy bounds.",
    summary: `${formatPercent(100 - overview.errorRate)} of ${overview.totalRequests.toLocaleString()} requests succeeded with a p95 latency of ${formatMs(overview.p95LatencyMs)}${
      overview.d1RetentionRate !== null
        ? ` and ${formatPercent(overview.d1RetentionRate)} Day-1 visitor retention.`
        : "."
    }`
  };
}

export function buildPriorityActions(
  routes: RouteMetric[],
  errors: ErrorGroupSummary[],
  queryString: string
): PriorityAction[] {
  const actions: PriorityAction[] = [];
  const qs = queryString ? `?${queryString}` : "";

  // 1. Highest-volume error group
  const topError = errors[0];
  if (topError) {
    const totalErrorEvents = errors.reduce((sum, g) => sum + g.count, 0);
    const sharePct =
      totalErrorEvents > 0 ? Math.round((topError.count / totalErrorEvents) * 100) : 0;

    actions.push({
      id: `err-${topError.fingerprint}`,
      severity: sharePct >= 30 || topError.affectedUsers >= 10 ? "critical" : "warning",
      category: `${topError.source.toUpperCase()} ERROR`,
      title: `${topError.errorName}: ${topError.message}`,
      whyItMatters: `Causes ${sharePct}% of grouped failures and impacted ${topError.affectedUsers} user${topError.affectedUsers === 1 ? "" : "s"}${
        topError.sampleRoute ? ` on ${topError.sampleRoute}` : ""
      }.`,
      metricBadge: `${topError.count} events`,
      href: topError.sampleTraceId ? `/traces/${topError.sampleTraceId}${qs}` : `/errors${qs}`,
      cta: topError.sampleTraceId ? "View failing trace" : "Inspect error"
    });
  }

  // 2. Slowest route with child-span bottleneck attribution
  const slowRoute = [...routes].sort((a, b) => b.p95Ms - a.p95Ms)[0];
  if (slowRoute && slowRoute.p95Ms >= 200) {
    actions.push({
      id: `slow-${slowRoute.method}-${slowRoute.route}`,
      severity: slowRoute.p95Ms >= 1000 ? "critical" : "warning",
      category: "LATENCY BOTTLENECK",
      title: `${slowRoute.method} ${slowRoute.route}`,
      whyItMatters: slowRoute.topSlowSpan
        ? `Main time consumer is ${slowRoute.topSlowSpan.name} (${formatMs(slowRoute.topSlowSpan.avgDurationMs)} avg, ${slowRoute.topSlowSpan.sharePercent}% of total request duration).`
        : `Worst 5% of callers wait ${formatMs(slowRoute.p95Ms)} (median ${formatMs(slowRoute.p50Ms)}).`,
      metricBadge: `${formatMs(slowRoute.p95Ms)} p95`,
      href: `/api-performance${qs}`,
      cta: "Inspect route"
    });
  }

  // 3. Route with highest 5xx rate (distinct from slowest if possible)
  const flakyRoute = [...routes]
    .filter((r) => r.error5xx > 0 && `${r.method}:${r.route}` !== `${slowRoute?.method}:${slowRoute?.route}`)
    .sort((a, b) => b.error5xx - a.error5xx)[0];

  if (flakyRoute) {
    actions.push({
      id: `5xx-${flakyRoute.method}-${flakyRoute.route}`,
      severity: flakyRoute.errorRate >= 5 ? "critical" : "info",
      category: "SERVER 5XX SPIKE",
      title: `${flakyRoute.method} ${flakyRoute.route}`,
      whyItMatters: `Returned ${flakyRoute.error5xx} server errors (${formatPercent(flakyRoute.errorRate)} error rate) across ${flakyRoute.count} requests.`,
      metricBadge: `${flakyRoute.error5xx} 5xx`,
      href: `/api-performance${qs}`,
      cta: "Check traces"
    });
  } else if (errors[1] && actions.length < 3) {
    const second = errors[1];
    actions.push({
      id: `err-${second.fingerprint}`,
      severity: "info",
      category: `${second.source.toUpperCase()} ERROR`,
      title: `${second.errorName}: ${second.message}`,
      whyItMatters: `Hit ${second.affectedUsers} user${second.affectedUsers === 1 ? "" : "s"} across ${second.affectedSessions} session${second.affectedSessions === 1 ? "" : "s"}.`,
      metricBadge: `${second.count} events`,
      href: second.sampleTraceId ? `/traces/${second.sampleTraceId}${qs}` : `/errors${qs}`,
      cta: second.sampleTraceId ? "View failing trace" : "Inspect error"
    });
  }

  return actions.slice(0, 3);
}

export function summarizeImpact(
  buckets: ImpactCorrelationBucket[],
  category: "latency" | "errors"
): ImpactDeltaSummary {
  const rows = buckets.filter((b) => b.category === category && b.visitors > 0);
  const sampleSize = rows.reduce((sum, r) => sum + r.visitors, 0);

  if (rows.length < 2 || sampleSize === 0) {
    return {
      headline: "More multi-day data needed",
      detail: "Collect at least two days of visitor sessions to measure repeat-visit impact.",
      deltaPoints: null,
      tone: "neutral",
      sampleSize
    };
  }

  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const delta = last.returnRate - first.returnRate;
  const absDelta = Math.abs(delta).toFixed(1);

  if (category === "errors") {
    if (delta <= -3) {
      return {
        headline: `${absDelta} pp lower return rate after errors`,
        detail: `Visitors without errors returned ${formatPercent(first.returnRate)} of the time vs. ${formatPercent(last.returnRate)} when encountering 1+ error.`,
        deltaPoints: delta,
        tone: delta <= -10 ? "danger" : "warn",
        sampleSize
      };
    }
    return {
      headline: "Minimal error-driven churn detected",
      detail: `Error-free visitors returned at ${formatPercent(first.returnRate)} compared with ${formatPercent(last.returnRate)} after errors.`,
      deltaPoints: delta,
      tone: "good",
      sampleSize
    };
  }

  if (delta <= -3) {
    return {
      headline: `${absDelta} pp drop from ${first.bucket} to ${last.bucket}`,
      detail: `Fast visits (${first.bucket}) retained ${formatPercent(first.returnRate)} of users, while ${last.bucket} retained ${formatPercent(last.returnRate)}.`,
      deltaPoints: delta,
      tone: delta <= -12 ? "danger" : "warn",
      sampleSize
    };
  }

  return {
    headline: "Retention holds steady across latency tiers",
    detail: `Return rate stayed near ${formatPercent(first.returnRate)} (${first.bucket}) vs. ${formatPercent(last.returnRate)} (${last.bucket}).`,
    deltaPoints: delta,
    tone: "good",
    sampleSize
  };
}

export function summarizeTraceComposition(trace: TraceWaterfall): {
  layerShares: Array<{ kind: SpanKind; label: string; totalMs: number; sharePct: number; count: number }>;
  slowestSpan: TraceWaterfall["spans"][number] | null;
  nPlusOneWarning: { name: string; count: number; totalMs: number } | null;
} {
  const counts = new Map<string, { count: number; totalMs: number }>();
  const kindTotals = new Map<SpanKind, { totalMs: number; count: number }>();

  let slowestSpan: TraceWaterfall["spans"][number] | null = null;
  for (const s of trace.spans) {
    const prevKind = kindTotals.get(s.kind) ?? { totalMs: 0, count: 0 };
    kindTotals.set(s.kind, {
      totalMs: prevKind.totalMs + s.durationMs,
      count: prevKind.count + 1
    });

    if (s.kind === "db") {
      const key = `${s.dbCollection ?? "collection"}.${s.dbOperation ?? s.name}`;
      const prev = counts.get(key) ?? { count: 0, totalMs: 0 };
      counts.set(key, { count: prev.count + 1, totalMs: prev.totalMs + s.durationMs });
    }

    if (s.kind !== "http" && (!slowestSpan || s.durationMs > slowestSpan.durationMs)) {
      slowestSpan = s;
    }
  }

  if (!slowestSpan && trace.spans.length > 0) {
    slowestSpan = [...trace.spans].sort((a, b) => b.durationMs - a.durationMs)[0] ?? null;
  }

  const labels: Record<SpanKind, string> = {
    db: "Database",
    external: "External API",
    internal: "App / Internal",
    http: "HTTP Span"
  };

  // Show child layers first; fall back to HTTP if trace only has root span.
  const childKinds: SpanKind[] = ["db", "external", "internal"];
  const childSum = childKinds.reduce((acc, k) => acc + (kindTotals.get(k)?.totalMs ?? 0), 0);
  const denom = Math.max(1, childSum > 0 ? childSum : (kindTotals.get("http")?.totalMs ?? trace.totalDurationMs));

  const layerShares = (childSum > 0 ? childKinds : (["http"] as SpanKind[]))
    .filter((k) => (kindTotals.get(k)?.count ?? 0) > 0)
    .map((k) => {
      const entry = kindTotals.get(k)!;
      return {
        kind: k,
        label: labels[k],
        totalMs: entry.totalMs,
        sharePct: Math.round((entry.totalMs / denom) * 100),
        count: entry.count
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs);

  let nPlusOneWarning: { name: string; count: number; totalMs: number } | null = null;
  for (const [name, info] of counts.entries()) {
    if (info.count >= 4 && (!nPlusOneWarning || info.count > nPlusOneWarning.count)) {
      nPlusOneWarning = { name, count: info.count, totalMs: info.totalMs };
    }
  }

  return { layerShares, slowestSpan, nPlusOneWarning };
}

export function summarizeWebVitalsHealth(pages: PageMetric[]): {
  good: number;
  needsWork: number;
  poor: number;
} {
  let good = 0;
  let needsWork = 0;
  let poor = 0;
  for (const p of pages) {
    for (const [metric, val] of [
      ["LCP", p.lcpP75],
      ["INP", p.inpP75],
      ["CLS", p.clsP75]
    ] as const) {
      const r = rateCoreVital(metric, val);
      if (r.tone === "good") good++;
      else if (r.tone === "warn") needsWork++;
      else if (r.tone === "danger") poor++;
    }
  }
  return { good, needsWork, poor };
}

/**
 * Computes a real 0–100 health score from observed error rate, p95 latency,
 * and Day-1 retention (when available). Returns null when there is no data.
 */
export function computeHealthScore(overview: OverviewMetrics): {
  score: number | null;
  tier: string;
  successRate: number;
} {
  if (overview.totalRequests === 0 && overview.errorCount === 0) {
    return { score: null, tier: "Awaiting data", successRate: 100 };
  }

  const successRate = Math.max(0, Math.min(100, 100 - overview.errorRate));
  // Error penalty: up to 50 pts (each 1% error costs ~5 pts)
  const errPenalty = Math.min(50, overview.errorRate * 5);
  // Latency penalty: 0 pts under 200ms, smoothly up to 38 pts at 2000ms+
  const latPenalty =
    overview.p95LatencyMs <= 200
      ? 0
      : Math.min(38, ((overview.p95LatencyMs - 200) / 1800) * 38);

  const raw = Math.round(Math.max(0, Math.min(100, 100 - errPenalty - latPenalty)));
  const tier =
    raw >= 85 ? "Optimal tier" : raw >= 65 ? "Stable tier" : raw >= 40 ? "Watch tier" : "Action tier";

  return { score: raw, tier, successRate };
}
