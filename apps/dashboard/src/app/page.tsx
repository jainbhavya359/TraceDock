import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ImpactCorrelationChart } from "@/components/Charts";
import { KpiCard } from "@/components/KpiCard";
import {
  formatCompact,
  formatMs,
  formatPercent,
  formatRelative,
  parseDashboardFilter
} from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export default async function OverviewPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();
  const range = { fromMs: filter.fromMs, toMs: filter.toMs, service: filter.service };

  const overview = store.getOverview(range);
  const routes = store.getRouteMetrics(range).slice(0, 5);
  const errors = store.getErrorGroups({ ...range, limit: 5 });
  const impact = store.getImpactCorrelation(range);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Overview</h1>
          <p className="mt-1 text-sm text-[#8b9bb4]">
            Live snapshot of API reliability, latency, sessions, and retention impact.
          </p>
        </div>
        {overview.totalRequests === 0 && errors.length === 0 ? (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-300">
            Waiting for events on <code className="font-mono">POST /api/v1/ingest</code> (or run Phase 7 seed script)
          </div>
        ) : null}
      </div>

      {/* Primary KPI row */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Error Rate"
          value={formatPercent(overview.errorRate)}
          sublabel={`${formatCompact(overview.errorCount)} errors across ${formatCompact(overview.totalRequests)} requests`}
          tone={overview.errorRate >= 5 ? "danger" : overview.errorRate >= 1 ? "warn" : "good"}
        />
        <KpiCard
          label="p95 API Latency"
          value={formatMs(overview.p95LatencyMs)}
          sublabel={`p50 ${formatMs(overview.p50LatencyMs)} · p99 ${formatMs(overview.p99LatencyMs)}`}
          tone={overview.p95LatencyMs >= 1000 ? "danger" : overview.p95LatencyMs >= 400 ? "warn" : "accent"}
        />
        <KpiCard
          label="Active Sessions"
          value={formatCompact(overview.activeSessions)}
          sublabel={`${formatCompact(overview.uniqueVisitors)} unique visitors`}
        />
        <KpiCard
          label="Retention Snapshot"
          value={overview.d1RetentionRate !== null ? formatPercent(overview.d1RetentionRate) : "—"}
          sublabel={`D1 (n=${overview.d1CohortSize}) · D7 ${
            overview.d7RetentionRate !== null
              ? `${formatPercent(overview.d7RetentionRate)} (n=${overview.d7CohortSize})`
              : "—"
          }`}
          tone="good"
        />
      </section>

      {/* Slow routes + top errors */}
      <section className="grid gap-5 lg:grid-cols-2">
        <div className="td-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1e2a3d] px-5 py-3.5">
            <h2 className="text-sm font-medium text-white">Slowest API Routes</h2>
            <Link
              href={`/api-performance?${filter.queryString}`}
              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {routes.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#7387a4]">No HTTP spans recorded yet.</div>
          ) : (
            <div className="divide-y divide-[#182233]">
              {routes.map((r) => (
                <div
                  key={`${r.method}:${r.route}`}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#182438] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                        {r.method}
                      </span>
                      <span className="truncate font-mono text-[#e6edf7]">{r.route}</span>
                    </div>
                    {r.topSlowSpan ? (
                      <div className="mt-1 truncate text-[11px] text-[#7387a4]">
                        Top driver: <span className="text-emerald-300/90">{r.topSlowSpan.name}</span>{" "}
                        ({formatMs(r.topSlowSpan.avgDurationMs)} avg)
                      </div>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="font-semibold text-amber-300">{formatMs(r.p95Ms)}</div>
                    <div className="text-[11px] text-[#7387a4]">p95 · {r.count} req</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="td-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1e2a3d] px-5 py-3.5">
            <h2 className="text-sm font-medium text-white">Top Error Groups</h2>
            <Link
              href={`/errors?${filter.queryString}`}
              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
            >
              Explore <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {errors.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#7387a4]">No error groups recorded yet.</div>
          ) : (
            <div className="divide-y divide-[#182233]">
              {errors.map((g) => (
                <div
                  key={g.fingerprint}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-rose-400">{g.errorName}</span>
                      <span className="text-[10px] uppercase text-[#7387a4]">{g.source}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[#cbd8eb]">{g.message}</p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-semibold text-white">{g.count}</div>
                    <div className="text-[11px] text-[#7387a4]">{formatRelative(g.lastSeenMs)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Latency vs return rate preview */}
      <section className="td-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-medium text-white">Latency Impact on Return Rate</h2>
            <p className="text-xs text-[#8b9bb4]">
              Percent of visitors who returned on a subsequent day, grouped by worst latency experienced.
            </p>
          </div>
          <Link
            href={`/retention?${filter.queryString}`}
            className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
          >
            Full retention view <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <ImpactCorrelationChart buckets={impact} category="latency" />
      </section>
    </div>
  );
}
