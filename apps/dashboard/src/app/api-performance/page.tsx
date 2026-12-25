import Link from "next/link";
import { RouteLatencyChart } from "@/components/Charts";
import {
  formatMs,
  formatPercent,
  formatRelative,
  parseDashboardFilter
} from "@/lib/params";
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
  const traces = store.getRecentTraces({ ...range, limit: 30 });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">
          API Performance & Bottlenecks
        </h1>
        <p className="mt-1 text-sm text-[#8b9bb4]">
          True linear-interpolated percentiles (`p50`/`p95`/`p99`) with slowest child-span attribution.
        </p>
      </div>

      <section className="td-card p-5">
        <h2 className="mb-3 text-sm font-medium text-white">Latency Distribution by Route</h2>
        <RouteLatencyChart routes={routes} />
      </section>

      <section className="td-card overflow-hidden">
        <div className="border-b border-[#1e2a3d] px-5 py-3.5">
          <h2 className="text-sm font-medium text-white">Route Breakdown</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1e2a3d] bg-[#0c121c] text-[11px] font-medium tracking-wide text-[#8b9bb4] uppercase">
              <tr>
                <th className="px-4 py-2.5">Route</th>
                <th className="px-3 py-2.5 text-right">Requests</th>
                <th className="px-3 py-2.5 text-right">p50</th>
                <th className="px-3 py-2.5 text-right">p95</th>
                <th className="px-3 py-2.5 text-right">p99</th>
                <th className="px-3 py-2.5 text-right">4xx / 5xx</th>
                <th className="px-3 py-2.5 text-right">Error %</th>
                <th className="px-4 py-2.5">Slowest Span Contributor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182233]">
              {routes.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-[#7387a4]">
                    No API routes recorded in this window.
                  </td>
                </tr>
              ) : (
                routes.map((r) => (
                  <tr key={`${r.method}:${r.route}`} className="hover:bg-[#141e2e]">
                    <td className="px-4 py-3 font-mono text-[#e6edf7]">
                      <span className="mr-2 rounded bg-[#182438] px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                        {r.method}
                      </span>
                      {r.route}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#cbd8eb]">
                      {r.count}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-300">
                      {formatMs(r.p50Ms)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-sky-300">
                      {formatMs(r.p95Ms)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-300">
                      {formatMs(r.p99Ms)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#9cb0cc]">
                      {r.error4xx} /{" "}
                      <span className={r.error5xx > 0 ? "text-rose-400" : ""}>{r.error5xx}</span>
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular-nums ${
                        r.errorRate >= 5
                          ? "text-rose-400"
                          : r.errorRate > 0
                            ? "text-amber-300"
                            : "text-[#8b9bb4]"
                      }`}
                    >
                      {formatPercent(r.errorRate)}
                    </td>
                    <td className="px-4 py-3 text-[#9cb0cc]">
                      {r.topSlowSpan ? (
                        <div>
                          <span className="font-mono text-emerald-300/90">{r.topSlowSpan.name}</span>{" "}
                          <span className="text-[11px] text-[#7387a4]">
                            ({formatMs(r.topSlowSpan.avgDurationMs)} · {r.topSlowSpan.sharePercent}%)
                          </span>
                        </div>
                      ) : (
                        <span className="text-[#566985]">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="td-card overflow-hidden">
        <div className="border-b border-[#1e2a3d] px-5 py-3.5">
          <h2 className="text-sm font-medium text-white">Recent Request Traces</h2>
          <p className="text-xs text-[#8b9bb4]">
            Click any trace ID to inspect its full waterfall (API → DB → external calls).
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1e2a3d] bg-[#0c121c] text-[11px] font-medium tracking-wide text-[#8b9bb4] uppercase">
              <tr>
                <th className="px-4 py-2.5">Trace ID</th>
                <th className="px-3 py-2.5">Route</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Duration</th>
                <th className="px-3 py-2.5 text-right">Spans</th>
                <th className="px-4 py-2.5 text-right">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182233]">
              {traces.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#7387a4]">
                    No traces recorded yet.
                  </td>
                </tr>
              ) : (
                traces.map((t) => (
                  <tr key={t.traceId} className="hover:bg-[#141e2e]">
                    <td className="px-4 py-2.5 font-mono">
                      <Link
                        href={`/traces/${t.traceId}?${filter.queryString}`}
                        className="text-sky-400 hover:text-sky-300 hover:underline"
                      >
                        {t.traceId.slice(0, 12)}…
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#e6edf7]">
                      {t.method ?? "—"} {t.route ?? "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`td-badge ${
                          t.status === "error"
                            ? "bg-rose-500/15 text-rose-300"
                            : "bg-emerald-500/15 text-emerald-300"
                        }`}
                      >
                        {t.httpStatus ?? t.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#d6e0f0]">
                      {formatMs(t.durationMs)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#9cb0cc]">
                      {t.spanCount}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#7387a4]">
                      {formatRelative(t.startedAtMs)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
