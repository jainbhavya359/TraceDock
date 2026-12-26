import { ApiPerformanceClient } from "@/components/ApiPerformanceClient";
import { RouteLatencyChart } from "@/components/Charts";
import { formatMs, formatPercent, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export default async function ApiPerformancePage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();
  const range = { fromMs: filter.fromMs, toMs: filter.toMs, service: filter.service };

  const routes = store.getRouteMetrics(range);
  const traces = store.getRecentTraces({ ...range, limit: 40 });

  const slowest = routes[0];
  const worstErrorRoute = [...routes].sort((a, b) => b.error5xx - a.error5xx)[0];

  return (
    <div className="space-y-6">
      <header className="pt-1">
        <p className="text-[14px] font-medium text-[#6d6960]">
          Performance & distributed traces · Last {filter.rangeKey}
        </p>
        <h1 className="mt-1 text-[34px] leading-[1.08] font-bold tracking-tight text-[#141210] md:text-[40px]">
          API & Traces{" "}
          <span className="font-medium text-[#8a867e]">({routes.length})</span>
        </h1>
      </header>

      {/* Bold Yellow + Obsidian Spotlight Deck */}
      {routes.length > 0 ? (
        <section className="grid gap-5 md:grid-cols-2">
          <div className="rounded-[28px] bg-[#f5ec2b] p-6 text-[#141210]">
            <div className="text-[12px] font-semibold text-[#4d4913]">Slowest endpoint</div>
            <div className="mt-2 truncate font-mono text-[18px] font-bold">
              {slowest?.method} {slowest?.route}
            </div>
            <div className="mt-3 flex items-baseline gap-2 tabular-nums">
              <span className="text-[36px] leading-none font-bold">{formatMs(slowest?.p95Ms)}</span>
              <span className="text-[13px] font-semibold text-[#4d4913]">p95 latency</span>
            </div>
            <p className="mt-2 text-[12px] text-[#3d3a10]">
              {slowest?.topSlowSpan
                ? `Primary driver: ${slowest.topSlowSpan.name} (${slowest.topSlowSpan.sharePercent}% share).`
                : `Median p50 is ${formatMs(slowest?.p50Ms)} · worst 1% reaches ${formatMs(slowest?.p99Ms)}.`}
            </p>
          </div>

          <div className="td-obsidian-card p-6">
            <div className="text-[12px] font-semibold text-[#b5afa7]">Reliability hotspot</div>
            {worstErrorRoute && worstErrorRoute.error5xx > 0 ? (
              <>
                <div className="mt-2 truncate font-mono text-[18px] font-bold text-[#f7f5f0]">
                  {worstErrorRoute.method} {worstErrorRoute.route}
                </div>
                <div className="mt-3 flex items-baseline gap-2 tabular-nums">
                  <span className="text-[36px] leading-none font-bold text-[#f0b0a1]">
                    {worstErrorRoute.error5xx}
                  </span>
                  <span className="text-[13px] font-semibold text-[#b5afa7]">server 5xx errors</span>
                </div>
                <p className="mt-2 text-[12px] text-[#b7b1a8]">
                  {formatPercent(worstErrorRoute.errorRate)} total error rate across{" "}
                  {worstErrorRoute.count.toLocaleString()} requests.
                </p>
              </>
            ) : (
              <>
                <div className="mt-2 text-[22px] font-bold text-[#6ed4b2]">
                  Zero 5xx failures
                </div>
                <p className="mt-2 text-[13px] text-[#b7b1a8]">
                  Every tracked API route completed cleanly during this window.
                </p>
              </>
            )}
          </div>
        </section>
      ) : null}

      {/* Comparison Chart */}
      <section className="td-card p-6">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-bold tracking-tight text-[#141210]">
              Latency distribution
            </h2>
            <p className="mt-0.5 text-[12px] text-[#6d6960]">
              p50 typical user · p95 slow 5% · p99 worst 1% tail (dashed lines at 200ms & 1s).
            </p>
          </div>
        </div>
        <RouteLatencyChart routes={routes} />
      </section>

      <ApiPerformanceClient routes={routes} traces={traces} queryString={filter.queryString} />
    </div>
  );
}
