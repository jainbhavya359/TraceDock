import { notFound } from "next/navigation";
import { Activity, AlertTriangle, Clock } from "lucide-react";
import { ApiPerformanceClient } from "@/components/ApiPerformanceClient";
import { RouteLatencyChart } from "@/components/Charts";
import { KpiTile } from "@/components/InsightaWidgets";
import { classifyLatency } from "@/lib/insights";
import { formatMs, formatPercent, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ProjectTracesPage({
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

  const range = { fromMs: filter.fromMs, toMs: filter.toMs, projectId: project.id };
  const [routes, traces] = await Promise.all([
    store.getRouteMetrics(range),
    store.getRecentTraces({ ...range, limit: 40 })
  ]);
  const slowest = routes[0];
  const worstErrorRoute = [...routes].sort((a, b) => b.error5xx - a.error5xx)[0];
  const totalRequests = routes.reduce((acc, r) => acc + r.count, 0);
  const base = `/projects/${project.id}`;

  return (
    <div className="space-y-4">
      <div className="pb-1">
        <h1 className="text-[24px] font-semibold tracking-tight text-white">
          API & Traces <span className="font-normal text-[#656572]">({routes.length})</span>
        </h1>
        <p className="text-[13px] text-[#858594]">
          {project.name} endpoints, percentile latency, and request waterfalls · Last {filter.rangeKey}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiTile
          label="Tracked Requests"
          value={totalRequests.toLocaleString()}
          badge={`${routes.length} routes`}
          badgeTone="violet"
          href={`${base}/traces`}
          icon={<Activity className="h-3.5 w-3.5" />}
        />
        <KpiTile
          label="Slowest p95"
          value={slowest ? formatMs(slowest.p95Ms) : "—"}
          badge={slowest ? classifyLatency(slowest.p95Ms).label : "no data"}
          badgeTone={!slowest ? "muted" : slowest.p95Ms < 400 ? "lime" : "orange"}
          href={`${base}/traces`}
          icon={<Clock className="h-3.5 w-3.5" />}
        />
        <KpiTile
          label="Worst 5xx Route"
          value={worstErrorRoute && worstErrorRoute.error5xx > 0 ? String(worstErrorRoute.error5xx) : "0"}
          badge={
            worstErrorRoute && worstErrorRoute.error5xx > 0
              ? formatPercent(worstErrorRoute.errorRate)
              : "clean"
          }
          badgeTone={worstErrorRoute && worstErrorRoute.error5xx > 0 ? "orange" : "lime"}
          href={`${base}/errors`}
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
      </div>

      <section className="td-card p-5">
        <h2 className="mb-3 text-[14px] font-medium text-[#e4e4ea]">Latency Distribution</h2>
        <RouteLatencyChart routes={routes} />
      </section>

      <ApiPerformanceClient
        routes={routes}
        traces={traces}
        queryString={filter.rangeKey !== "7d" ? `range=${filter.rangeKey}` : ""}
        tracesBasePath={`${base}/traces`}
      />
    </div>
  );
}
