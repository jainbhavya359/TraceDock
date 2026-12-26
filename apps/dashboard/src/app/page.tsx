import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Gauge,
  Sparkles,
  TrendingUp
} from "lucide-react";
import { ImpactCorrelationChart } from "@/components/Charts";
import { HealthGaugeCard } from "@/components/HealthGauge";
import {
  buildHealthBriefing,
  buildPriorityActions,
  classifyLatency,
  computeHealthScore,
  summarizeImpact
} from "@/lib/insights";
import {
  formatCompact,
  formatMs,
  formatPercent,
  formatRelative,
  parseDashboardFilter
} from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

function splitMetricParts(value: number, suffix: string): { whole: string; frac: string } {
  if (!Number.isFinite(value)) return { whole: "—", frac: "" };
  if (suffix === "ms") {
    if (value >= 1000) {
      const s = (value / 1000).toFixed(2);
      const [whole, frac] = s.split(".");
      return { whole: whole ?? "0", frac: `.${frac ?? "00"}s` };
    }
    return { whole: String(Math.round(value)), frac: "ms" };
  }
  const fixed = value.toFixed(1);
  const [whole, frac] = fixed.split(".");
  return { whole: whole ?? "0", frac: `.${frac ?? "0"}%` };
}

export default async function OverviewPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();
  const range = { fromMs: filter.fromMs, toMs: filter.toMs, service: filter.service };

  const overview = store.getOverview(range);
  const allRoutes = store.getRouteMetrics(range);
  const allErrors = store.getErrorGroups({ ...range, limit: 20 });
  const impact = store.getImpactCorrelation(range);

  const routes = allRoutes.slice(0, 4);
  const errors = allErrors.slice(0, 4);
  const totalErrorEvents = allErrors.reduce((acc, g) => acc + g.count, 0);

  const briefing = buildHealthBriefing(overview, allRoutes, allErrors);
  const health = computeHealthScore(overview);
  const actions = buildPriorityActions(allRoutes, allErrors, filter.queryString);
  const latencyImpact = summarizeImpact(impact, "latency");
  const errorImpact = summarizeImpact(impact, "errors");
  const isEmpty = overview.totalRequests === 0 && allErrors.length === 0;

  const qs = filter.queryString ? `?${filter.queryString}` : "";
  const topAction = actions[0] ?? null;
  const slowestRoute = allRoutes[0] ?? null;
  const topError = allErrors[0] ?? null;

  const p95Parts = splitMetricParts(overview.p95LatencyMs, "ms");
  const errParts = splitMetricParts(overview.errorRate, "%");

  return (
    <div className="space-y-7">
      {/* Greeting & Split-Tone Headline (Image 1 + Image 2 synthesis) */}
      <header className="flex flex-wrap items-end justify-between gap-4 pt-1">
        <div>
          <p className="text-[14px] font-medium text-[#6d6960]">
            {filter.service ? `Service · ${filter.service}` : "All connected services"} · Last {filter.rangeKey}
          </p>
          <h1 className="mt-1 text-[34px] leading-[1.08] font-bold tracking-tight text-[#141210] md:text-[42px]">
            System Health{" "}
            <span className="font-medium text-[#8a867e]">
              ({allRoutes.length})
            </span>
          </h1>
        </div>

        <Link
          href={`/api-performance${qs}`}
          className="inline-flex items-center gap-2 rounded-full bg-[#faf9f5] py-1.5 pr-1.5 pl-4 text-[13px] font-semibold text-[#141210] shadow-[0_1px_2px_rgba(20,18,16,0.05)] transition-colors hover:bg-white"
        >
          <span>Live traces</span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#141210] text-[#faf9f5]">
            <ArrowUpRight className="h-4 w-4" />
          </span>
        </Link>
      </header>

      {/* SIGNATURE HERO GRID — Left: Obsidian Radial Gauge | Right: Stacked Yellow/Black Deck */}
      <section className="grid gap-6 lg:grid-cols-12">
        {/* Left: Obsidian Health Tracker Gauge (Image 2) */}
        <div className="lg:col-span-6">
          <HealthGaugeCard
            score={health.score}
            tier={health.tier}
            statusLabel={briefing.status === "NO DATA" ? "No data" : briefing.status.charAt(0) + briefing.status.slice(1).toLowerCase()}
            successRate={health.successRate}
            windowLabel={filter.rangeKey}
            summaryText={briefing.summary}
            apiHref={`/api-performance${qs}`}
            errorsHref={`/errors${qs}`}
          />
        </div>

        {/* Right: Stacked Electric Yellow + Obsidian Card Deck (Image 1) + Balance Readout */}
        <div className="flex flex-col justify-between gap-5 lg:col-span-6">
          {/* Overlapping Card Stack */}
          <div className="relative pt-1">
            {/* Back Card: Electric Acid Yellow — Latency Card */}
            <div className="rounded-[28px] bg-[#f5ec2b] px-6 pt-5 pb-16 text-[#141210] shadow-[0_10px_28px_-14px_rgba(20,18,16,0.22)]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <svg viewBox="0 0 36 22" className="h-5 w-8" aria-hidden="true">
                    <circle cx="11" cy="11" r="9.5" fill="none" stroke="#141210" strokeWidth="1.6" />
                    <circle cx="23" cy="11" r="9.5" fill="#141210" />
                  </svg>
                  <span className="text-[12px] font-semibold tracking-tight">Tail Latency</span>
                </div>
                <div className="font-mono text-[14px] font-semibold tracking-wide tabular-nums">
                  p95 · {formatMs(overview.p95LatencyMs)}
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[12px] text-[#3d3a10]">
                <span>Median p50: {formatMs(overview.p50LatencyMs)}</span>
                <span className="font-mono">Worst 1% p99: {formatMs(overview.p99LatencyMs)}</span>
              </div>
            </div>

            {/* Front Card: Pitch Black — Active Sessions & Retention Card */}
            <div className="relative -mt-12 rounded-[28px] bg-[#0d0c0b] px-6 py-6 text-[#f7f5f0] shadow-[0_22px_36px_-18px_rgba(20,18,16,0.55)]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#dcdef5]" />
                  <span className="text-[13px] font-semibold">Audience & Retention</span>
                </div>
                <span className="font-mono text-[13px] text-[#cfcac0] tabular-nums">
                  {formatCompact(overview.activeSessions)} sessions
                </span>
              </div>

              <div className="mt-5 flex items-end justify-between gap-4">
                <div>
                  <div className="text-[10px] font-medium tracking-[0.12em] text-[#9b958c] uppercase">
                    Unique Visitors
                  </div>
                  <div className="mt-1 text-[28px] leading-none font-bold tracking-tight tabular-nums">
                    {formatCompact(overview.uniqueVisitors)}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-[10px] font-medium tracking-[0.12em] text-[#9b958c] uppercase">
                    Day-1 / Day-7
                  </div>
                  <div className="mt-1 font-mono text-[15px] font-semibold tabular-nums text-[#f5ec2b]">
                    {overview.d1RetentionRate !== null ? formatPercent(overview.d1RetentionRate) : "—"}
                    <span className="mx-1.5 text-[#66625c]">/</span>
                    <span className="text-[#dcdef5]">
                      {overview.d7RetentionRate !== null ? formatPercent(overview.d7RetentionRate) : "—"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Big Split-Tone Summary Readout (Image 1 "$368.45" aesthetic) */}
          <div className="td-card flex flex-wrap items-end justify-between gap-4 px-6 py-5">
            <div>
              <div className="text-[12px] font-medium text-[#6d6960]">Error Rate</div>
              <div className="mt-1 flex items-baseline tabular-nums leading-none">
                <span className="text-[40px] font-bold tracking-tight text-[#141210]">
                  {errParts.whole}
                </span>
                <span className="text-[28px] font-semibold tracking-tight text-[#8a867e]">
                  {errParts.frac}
                </span>
              </div>
            </div>

            <div className="text-right">
              <div className="text-[12px] font-medium text-[#6d6960]">p95 Speed</div>
              <div className="mt-1 flex items-baseline justify-end gap-0.5 tabular-nums leading-none">
                <span className="text-[32px] font-bold tracking-tight text-[#141210]">
                  {p95Parts.whole}
                </span>
                <span className="text-[20px] font-semibold text-[#8a867e]">
                  {p95Parts.frac}
                </span>
              </div>
            </div>

            <div className="flex w-full items-center justify-between border-t border-black/6 pt-3 text-[12px] text-[#6d6960]">
              <span>{overview.totalRequests.toLocaleString()} total requests</span>
              <span className={overview.errorRate >= 2 ? "td-pill td-pill-blush" : "td-pill td-pill-good"}>
                {overview.errorCount} errors
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* IMPROVEMENT TIPS BANNER (exact Image 2 pill card) */}
      <Link
        href={topAction?.href ?? `/api-performance${qs}`}
        className="td-card flex items-center justify-between gap-4 px-5 py-4 transition-all hover:bg-white"
      >
        <div className="flex min-w-0 items-center gap-4">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-[#141210] text-[#f5ec2b]">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-[#141210]">
              {isEmpty
                ? "Ready for your first telemetry batch"
                : `${actions.length} priority suggestion${actions.length === 1 ? "" : "s"} in this window`}
            </div>
            <p className="mt-0.5 truncate text-[13px] text-[#6d6960]">
              {isEmpty
                ? "Run npm.cmd run seed locally or point an SDK at POST /api/v1/ingest."
                : topAction
                  ? `${topAction.title} — ${topAction.whyItMatters}`
                  : "All endpoints and error rates look calm right now."}
            </p>
          </div>
        </div>
        <ArrowUpRight className="h-5 w-5 shrink-0 text-[#141210]" />
      </Link>

      {/* QUICK ACTIONS — 3 Squircle Tiles (exact Image 2 Coral / White / Periwinkle triad!) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[18px] font-bold tracking-tight text-[#141210]">
            Investigate first
          </h2>
          <span className="text-[12px] font-medium text-[#8a867e]">Ranked by user impact</span>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {/* Tile 1: Soft Blush Coral (Urgent Error / Top Alert) */}
          <Link
            href={topError?.sampleTraceId ? `/traces/${topError.sampleTraceId}${qs}` : `/errors${qs}`}
            className="flex min-h-[154px] flex-col justify-between rounded-[26px] bg-[#f0b0a1] p-5 transition-transform hover:-translate-y-0.5"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#141210] text-[#faf9f5]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[16px] leading-tight font-bold text-[#141210]">
                {topError ? topError.errorName : "Urgent errors"}
              </div>
              <div className="mt-1 text-[12px] text-[#59261b]">
                {topError
                  ? `${topError.count} events · ${topError.affectedUsers} users affected`
                  : "Zero failures detected"}
              </div>
            </div>
          </Link>

          {/* Tile 2: Crisp White (Slowest Route) */}
          <Link
            href={`/api-performance${qs}`}
            className="td-card flex min-h-[154px] flex-col justify-between p-5 transition-transform hover:-translate-y-0.5"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#ecebe4] text-[#141210]">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <div className="truncate text-[16px] leading-tight font-bold text-[#141210]">
                {slowestRoute ? `${slowestRoute.method} ${slowestRoute.route}` : "API latency"}
              </div>
              <div className="mt-1 text-[12px] text-[#6d6960]">
                {slowestRoute
                  ? `${formatMs(slowestRoute.p95Ms)} p95${slowestRoute.topSlowSpan ? ` · ${slowestRoute.topSlowSpan.sharePercent}% in ${slowestRoute.topSlowSpan.name}` : ""}`
                  : "Compare endpoint speed"}
              </div>
            </div>
          </Link>

          {/* Tile 3: Soft Periwinkle (Retention Impact from Image 1) */}
          <Link
            href={`/retention${qs}`}
            className="flex min-h-[154px] flex-col justify-between rounded-[26px] bg-[#dcdef5] p-5 transition-transform hover:-translate-y-0.5"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#faf9f5] text-[#2f357a]">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[16px] leading-tight font-bold text-[#141210]">
                Retention impact
              </div>
              <div className="mt-1 text-[12px] text-[#3f4478]">
                {latencyImpact.deltaPoints !== null
                  ? latencyImpact.headline
                  : "Explore cohorts & Web Vitals"}
              </div>
            </div>
          </Link>
        </div>
      </section>

      {/* CLEAN ACTIVITY LISTS — Inspired by Image 1's rounded "Transactions" rows */}
      <section className="grid gap-6 lg:grid-cols-2">
        {/* Slowest Routes */}
        <div className="td-card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[18px] font-bold tracking-tight text-[#141210]">
              Slowest routes
            </h2>
            <Link
              href={`/api-performance${qs}`}
              className="text-[12px] font-semibold text-[#5c5952] hover:text-[#141210]"
            >
              View all
            </Link>
          </div>

          {routes.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#8a867e]">
              No HTTP route spans recorded yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {routes.map((r) => {
                const verdict = classifyLatency(r.p95Ms);
                return (
                  <Link
                    key={`${r.method}:${r.route}`}
                    href={`/api-performance${qs}`}
                    className="td-row flex items-center justify-between gap-3 p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#dcdef5] text-[#2f357a]">
                        <Activity className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold text-[#141210]">
                          {r.method} {r.route}
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-[#6d6960]">
                          {r.topSlowSpan
                            ? `${r.topSlowSpan.name} · ${r.topSlowSpan.sharePercent}% share`
                            : `${r.count.toLocaleString()} requests · ${verdict.label}`}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-[14px] font-bold text-[#141210]">
                        {formatMs(r.p95Ms)}
                      </div>
                      <div className="text-[11px] text-[#8a867e]">p95</div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Error Clusters */}
        <div className="td-card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[18px] font-bold tracking-tight text-[#141210]">
              Error clusters
            </h2>
            <Link
              href={`/errors${qs}`}
              className="text-[12px] font-semibold text-[#5c5952] hover:text-[#141210]"
            >
              View all
            </Link>
          </div>

          {errors.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#8a867e]">
              Zero grouped errors in this window.
            </div>
          ) : (
            <div className="space-y-2.5">
              {errors.map((g) => {
                const share =
                  totalErrorEvents > 0 ? Math.round((g.count / totalErrorEvents) * 100) : 0;
                return (
                  <Link
                    key={g.fingerprint}
                    href={g.sampleTraceId ? `/traces/${g.sampleTraceId}${qs}` : `/errors${qs}`}
                    className="td-row flex items-center justify-between gap-3 p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#f8dfd9] font-mono text-[13px] font-bold text-[#8f2d1f]">
                        {g.source === "server" ? "S" : "B"}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold text-[#141210]">
                          {g.errorName}
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-[#6d6960]">
                          {g.affectedUsers} users · {share}% share · {formatRelative(g.lastSeenMs)}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-[14px] font-bold text-[#b42318]">
                        {g.count}
                      </div>
                      <div className="text-[11px] text-[#8a867e]">events</div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Bottom Business Impact Card */}
      <section className="td-card p-6 md:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-bold tracking-tight text-[#141210]">
              How speed affects repeat visits
            </h2>
            <p className="mt-0.5 text-[13px] text-[#6d6960]">
              {latencyImpact.detail} {errorImpact.deltaPoints !== null ? `· ${errorImpact.headline}.` : ""}
            </p>
          </div>
          <Link
            href={`/retention${qs}`}
            className="rounded-full bg-[#ecebe4] px-4 py-2 text-[12px] font-semibold text-[#141210] transition-colors hover:bg-[#e1dfd6]"
          >
            Full retention view
          </Link>
        </div>
        <ImpactCorrelationChart buckets={impact} category="latency" compact />
      </section>
    </div>
  );
}
