import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Clock,
  Settings,
  Users
} from "lucide-react";
import { LatencyAreaChart } from "@/components/Charts";
import {
  BreakdownDonutCard,
  KpiTile,
  LedComparisonCard,
  QualityScoreArc,
  VioletInsightCard
} from "@/components/InsightaWidgets";
import {
  buildHealthBriefing,
  buildPriorityActions,
  classifyLatency,
  computeHealthScore
} from "@/lib/insights";
import {
  formatCompact,
  formatMs,
  formatPercent,
  formatRelative,
  parseDashboardFilter
} from "@/lib/params";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ProjectOverviewPage({
  params,
  searchParams
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { projectId } = await params;
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();

  const project = await store.findProjectByIdForOwner(projectId, user.id);
  if (!project) notFound();

  const base = `/projects/${project.id}`;
  const rangeQs = filter.rangeKey !== "7d" ? `?range=${filter.rangeKey}` : "";
  const range = { fromMs: filter.fromMs, toMs: filter.toMs, projectId: project.id };

  const spanMs = Math.max(60_000, filter.toMs - filter.fromMs);
  const [connection, overview, prevOverview, allRoutes, allErrors, recentTraces] = await Promise.all([
    store.getProjectConnectionStatus(project.id),
    store.getOverview(range),
    store.getOverview({
      fromMs: filter.fromMs - spanMs,
      toMs: filter.fromMs,
      projectId: project.id
    }),
    store.getRouteMetrics(range),
    store.getErrorGroups({ ...range, limit: 20 }),
    store.getRecentTraces({ ...range, limit: 18 })
  ]);
  const hasPrev = prevOverview.totalRequests > 0;
  const reqDeltaPct =
    hasPrev && overview.totalRequests > 0
      ? Math.round(((overview.totalRequests - prevOverview.totalRequests) / prevOverview.totalRequests) * 100)
      : null;
  const p95DeltaPct =
    hasPrev && prevOverview.p95LatencyMs > 0 && overview.totalRequests > 0
      ? Math.round(((overview.p95LatencyMs - prevOverview.p95LatencyMs) / prevOverview.p95LatencyMs) * 100)
      : null;
  const errDeltaPp =
    hasPrev && overview.totalRequests > 0
      ? Number((overview.errorRate - prevOverview.errorRate).toFixed(1))
      : null;

  const briefing = buildHealthBriefing(overview, allRoutes, allErrors);
  const health = computeHealthScore(overview);
  const actions = buildPriorityActions(
    allRoutes,
    allErrors,
    filter.rangeKey !== "7d" ? `range=${filter.rangeKey}` : ""
  );

  // Build glowing area chart points chronologically from recent traces
  const areaPoints = [...recentTraces]
    .reverse()
    .map((t, i) => ({
      label: t.route ? `${t.route.split("/").pop() || "/"}` : `#${i + 1}`,
      ms: Math.round(t.durationMs),
      status: t.status
    }));

  // LED Comparison scores: real Reliability (% ok) vs Speed score (inverse of p95 latency)
  const reliabilityScore = overview.totalRequests > 0 ? Math.max(0, 100 - overview.errorRate) : 0;
  const speedScore =
    overview.totalRequests > 0
      ? Math.max(5, Math.min(100, Math.round(100 - Math.max(0, overview.p95LatencyMs - 100) / 20)))
      : 0;

  // Build real 7x4 hatched/iris activity heatmap from recent traces & events by weekday × hour block
  const heatCols = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const heatRows = ["00h", "04h", "08h", "12h", "16h", "20h"];
  const heatCounts = new Map<string, number>();
  for (const t of recentTraces) {
    const d = new Date(t.startedAtMs);
    const col = d.getUTCDay();
    const row = Math.min(5, Math.floor(d.getUTCHours() / 4));
    const key = `${row}-${col}`;
    heatCounts.set(key, (heatCounts.get(key) ?? 0) + 1);
  }
  const maxHeat = Math.max(1, ...heatCounts.values());

  // Layer breakdown donut based on real routes' child span attributions
  let dbMs = 0;
  let extMs = 0;
  let appMs = 0;
  for (const r of allRoutes) {
    if (!r.topSlowSpan) continue;
    const est = r.topSlowSpan.avgDurationMs * r.count;
    if (r.topSlowSpan.kind === "db") dbMs += est;
    else if (r.topSlowSpan.kind === "external") extMs += est;
    else appMs += est;
  }
  const totalLayerMs = dbMs + extMs + appMs;
  const donutItems =
    totalLayerMs > 0
      ? [
          { label: "Database", pct: (dbMs / totalLayerMs) * 100, color: "#5b9cf6" },
          { label: "External API", pct: (extMs / totalLayerMs) * 100, color: "#34d399" },
          { label: "App / Other", pct: (appMs / totalLayerMs) * 100, color: "#1e3a63" }
        ].filter((i) => i.pct > 0)
      : [];

  const topAction = actions[0] ?? null;
  const slowestRoute = allRoutes[0] ?? null;
  const isEmpty = overview.totalRequests === 0 && allErrors.length === 0;

  return (
    <div className="space-y-4">
      {/* Header Row matching Insighta */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div className="flex items-center gap-3">
          <h1 className="text-[24px] font-semibold tracking-tight text-white">
            {project.name} Overview
          </h1>
          <span
            className={`td-pill ${
              connection.state === "connected"
                ? "td-pill-lime"
                : connection.state === "idle"
                  ? "td-pill-orange"
                  : "td-pill-muted"
            }`}
          >
            {connection.state === "connected"
              ? "Live"
              : connection.state === "idle"
                ? "Idle"
                : "Waiting"}
          </span>
          <span className="hidden text-[12px] text-[#656572] sm:inline">
            {connection.serverConnected ? "API connected" : "API waiting"} ·{" "}
            {connection.browserConnected ? "Web connected" : "Web waiting"}
          </span>
        </div>

        <Link
          href={`${base}/setup`}
          className="td-btn-violet inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold"
        >
          <Settings className="h-3.5 w-3.5" />
          Setup & Key
        </Link>
      </div>

      {/* Onboarding Banner only when zero data */}
      {isEmpty && connection.totalEvents === 0 ? (
        <div className="td-card flex flex-wrap items-center justify-between gap-4 border-[#5b9cf6]/35 bg-[#0f141e] p-5">
          <div>
            <div className="text-[15px] font-semibold text-white">
              Connect {project.name} in 2 lines
            </div>
            <p className="mt-1 text-[12px] text-[#9c9ca8]">
              Open Setup to copy your key and verify live Server API + Browser Web connections.
            </p>
          </div>
          <Link
            href={`${base}/setup`}
            className="td-btn-violet inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold"
          >
            Open Setup <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : null}

      {/* MAIN INSIGHTA BENTO GRID */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left 9 cols: KPI row + Area Chart + Comparison LED */}
        <div className="space-y-4 lg:col-span-9">
          {/* Row 1: 3 crisp KPI tiles */}
          <div className="grid gap-4 sm:grid-cols-3">
            <KpiTile
              label="Total Requests"
              value={formatCompact(overview.totalRequests)}
              badge={
                reqDeltaPct !== null
                  ? `${reqDeltaPct >= 0 ? "↑" : "↓"} ${Math.abs(reqDeltaPct)}% vs prev`
                  : overview.totalRequests > 0
                    ? `${allRoutes.length} routes`
                    : "awaiting"
              }
              badgeTone={
                reqDeltaPct !== null
                  ? reqDeltaPct >= 0
                    ? "violet"
                    : "muted"
                  : overview.totalRequests > 0
                    ? "lime"
                    : "muted"
              }
              href={`${base}/traces${rangeQs}`}
              icon={<Activity className="h-3.5 w-3.5" />}
            />
            <KpiTile
              label="p95 Latency"
              value={overview.totalRequests > 0 ? formatMs(overview.p95LatencyMs) : "—"}
              badge={
                p95DeltaPct !== null
                  ? `${p95DeltaPct > 0 ? "↑" : "↓"} ${Math.abs(p95DeltaPct)}% vs prev`
                  : overview.totalRequests > 0
                    ? classifyLatency(overview.p95LatencyMs).label
                    : "no data"
              }
              badgeTone={
                p95DeltaPct !== null
                  ? p95DeltaPct > 5
                    ? "orange"
                    : "lime"
                  : overview.totalRequests === 0
                    ? "muted"
                    : overview.p95LatencyMs < 400
                      ? "lime"
                      : "orange"
              }
              href={`${base}/traces${rangeQs}`}
              icon={<Clock className="h-3.5 w-3.5" />}
            />
            <KpiTile
              label="Error Rate"
              value={overview.totalRequests > 0 ? formatPercent(overview.errorRate) : "—"}
              badge={
                errDeltaPp !== null && errDeltaPp !== 0
                  ? `${errDeltaPp > 0 ? "+" : ""}${errDeltaPp} pp`
                  : `${overview.errorCount} errs`
              }
              badgeTone={
                errDeltaPp !== null && errDeltaPp !== 0
                  ? errDeltaPp > 0
                    ? "orange"
                    : "lime"
                  : overview.errorCount === 0
                    ? "lime"
                    : "orange"
              }
              href={`${base}/errors${rangeQs}`}
              icon={<AlertTriangle className="h-3.5 w-3.5" />}
            />
          </div>

          {/* Row 2: Glowing Violet Area Chart + LED Comparison Bars */}
          <div className="grid gap-4 xl:grid-cols-12">
            <div className="td-card p-5 xl:col-span-7">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-[14px] font-medium text-[#e4e4ea]">Request Latency</h2>
                  <p className="text-[11px] text-[#787886]">
                    Last {recentTraces.length} traced requests (median p50{" "}
                    {overview.totalRequests > 0 ? formatMs(overview.p50LatencyMs) : "—"})
                  </p>
                </div>
                <Link
                  href={`${base}/traces${rangeQs}`}
                  className="text-[11px] font-medium text-[#5b9cf6] hover:underline"
                >
                  All traces →
                </Link>
              </div>
              <LatencyAreaChart points={areaPoints} />
            </div>

            <div className="xl:col-span-5">
              <LedComparisonCard
                title="Reliability vs Speed"
                leftLabel="Uptime (%)"
                leftValue={reliabilityScore}
                rightLabel="Speed Index"
                rightValue={speedScore}
                note={briefing.summary}
              />
            </div>
          </div>
        </div>

        {/* Right 3 cols: Activity Heatmap Card (matches Insighta right panel) */}
        <div className="td-card flex flex-col justify-between p-5 lg:col-span-3">
          <div>
            <div className="text-[13px] font-medium text-[#e4e4ea]">Request Activity</div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-[#787886]">
              <span className="inline-flex items-center gap-1">
                <span className="td-hatch h-2.5 w-2.5 rounded-[2px]" />0
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-[2px] bg-[#1e3a63]" />
                Med
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-[2px] bg-[#5b9cf6]" />
                Peak
              </span>
            </div>

            {/* 6x7 Hatched + Violet Heatmap Grid */}
            <div className="mt-4 grid grid-cols-[26px_repeat(7,1fr)] gap-1.5">
              {heatRows.map((rowLabel, rIdx) => (
                <div key={rowLabel} className="contents">
                  <div className="flex items-center font-mono text-[9px] text-[#656572]">
                    {rowLabel}
                  </div>
                  {heatCols.map((_, cIdx) => {
                    const count = heatCounts.get(`${rIdx}-${cIdx}`) ?? 0;
                    const ratio = count / maxHeat;
                    const bg =
                      count === 0
                        ? "td-hatch"
                        : ratio >= 0.66
                          ? "bg-[#5b9cf6]"
                          : ratio >= 0.33
                            ? "bg-[#2a5699]"
                            : "bg-[#16253b]";
                    return (
                      <div
                        key={cIdx}
                        title={`${heatCols[cIdx]} ${rowLabel}: ${count} traces`}
                        className={`aspect-square rounded-[4px] ${bg}`}
                      />
                    );
                  })}
                </div>
              ))}
              <div />
              {heatCols.map((day) => (
                <div key={day} className="text-center font-mono text-[9px] text-[#656572]">
                  {day.slice(0, 2)}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 space-y-3">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#1e1e26]">
              <div
                className="bg-[#5b9cf6]"
                style={{ width: `${connection.serverConnected ? 65 : 0}%` }}
              />
              <div
                className="bg-[#34d399]"
                style={{ width: `${connection.browserConnected ? 35 : 0}%` }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <div className="text-[16px] font-semibold text-white tabular-nums">
                  {formatCompact(overview.uniqueVisitors)}
                </div>
                <div className="text-[#787886]">Visitors</div>
              </div>
              <div>
                <div className="text-[16px] font-semibold text-white tabular-nums">
                  {formatCompact(overview.activeSessions)}
                </div>
                <div className="text-[#787886]">Sessions</div>
              </div>
            </div>

            <div className="flex items-start gap-2 border-t border-[#1e1e26] pt-3 text-[11px] text-[#858594]">
              <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5b9cf6]" />
              <span>
                {connection.lastEventAtMs
                  ? `Last activity ${formatRelative(connection.lastEventAtMs)}.`
                  : "Waiting for incoming traffic."}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM INSIGHTA ROW: Glowing Violet Insights | Donut Breakdown | Quality Score Arc */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <VioletInsightCard
            headline={
              topAction
                ? topAction.whyItMatters
                : `${project.name} is running smoothly with zero critical bottlenecks detected.`
            }
            pill={topAction ? topAction.metricBadge : "All healthy"}
            href={
              topAction?.href.startsWith("/traces/")
                ? `${base}${topAction.href}`
                : topAction
                  ? `${base}/traces${rangeQs}`
                  : `${base}/setup`
            }
            progressRatio={health.score !== null ? health.score / 100 : 0.15}
          />
        </div>

        <div className="lg:col-span-5">
          <BreakdownDonutCard
            title="Time Breakdown"
            centerValue={slowestRoute ? formatMs(slowestRoute.p95Ms) : "—"}
            centerLabel="slowest p95"
            items={donutItems}
            note={
              slowestRoute?.topSlowSpan
                ? `Top driver on ${slowestRoute.method} ${slowestRoute.route} is ${slowestRoute.topSlowSpan.name}.`
                : "Add Mongoose or tracedFetch spans to see DB vs external time share."
            }
          />
        </div>

        <div className="lg:col-span-3">
          <QualityScoreArc
            score={health.score}
            label={health.tier}
            href={`${base}/traces${rangeQs}`}
          />
        </div>
      </div>

      {/* Compact Actionable Routes & Errors Tables */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="td-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1e1e26] px-5 py-3.5">
            <h2 className="text-[13px] font-medium text-[#e4e4ea]">Routes in {project.name}</h2>
            <Link
              href={`${base}/traces${rangeQs}`}
              className="text-[11px] font-medium text-[#5b9cf6] hover:underline"
            >
              View all →
            </Link>
          </div>
          {allRoutes.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#656572]">No routes recorded yet.</div>
          ) : (
            <div className="divide-y divide-[#1a1a22]">
              {allRoutes.slice(0, 5).map((r) => (
                <Link
                  key={`${r.method}:${r.route}`}
                  href={`${base}/traces${rangeQs}`}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs transition-colors hover:bg-[#16161b]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#1e1e28] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#5b9cf6]">
                        {r.method}
                      </span>
                      <span className="truncate font-mono text-[#e4e4ea]">{r.route}</span>
                    </div>
                    {r.topSlowSpan ? (
                      <div className="mt-0.5 truncate text-[11px] text-[#787886]">
                        {r.topSlowSpan.name} · {r.topSlowSpan.sharePercent}% share
                      </div>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className={r.p95Ms >= 1000 ? "text-[#fca5a5]" : "text-[#34d399]"}>
                      {formatMs(r.p95Ms)}
                    </div>
                    <div className="text-[10px] text-[#656572]">{r.count} req</div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="td-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1e1e26] px-5 py-3.5">
            <h2 className="text-[13px] font-medium text-[#e4e4ea]">Recent Errors</h2>
            <Link
              href={`${base}/errors${rangeQs}`}
              className="text-[11px] font-medium text-[#5b9cf6] hover:underline"
            >
              Explore →
            </Link>
          </div>
          {allErrors.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#656572]">
              Zero errors captured in {project.name}.
            </div>
          ) : (
            <div className="divide-y divide-[#1a1a22]">
              {allErrors.slice(0, 5).map((g) => (
                <Link
                  key={g.fingerprint}
                  href={
                    g.sampleTraceId
                      ? `${base}/traces/${g.sampleTraceId}${rangeQs}`
                      : `${base}/errors${rangeQs}`
                  }
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs transition-colors hover:bg-[#16161b]"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-[#fca5a5]">{g.errorName}</div>
                    <div className="mt-0.5 truncate text-[#9c9ca8]">{g.message}</div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="font-semibold text-white">{g.count}</div>
                    <div className="text-[10px] text-[#656572]">{formatRelative(g.lastSeenMs)}</div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
