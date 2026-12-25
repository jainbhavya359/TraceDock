import { ImpactCorrelationChart } from "@/components/Charts";
import { CohortMatrix } from "@/components/CohortMatrix";
import { formatMs, formatPercent, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

function vitalTone(metric: "LCP" | "INP" | "CLS", val: number | null): string {
  if (val === null) return "text-[#566985]";
  if (metric === "LCP") return val <= 2500 ? "text-emerald-400" : val <= 4000 ? "text-amber-300" : "text-rose-400";
  if (metric === "INP") return val <= 200 ? "text-emerald-400" : val <= 500 ? "text-amber-300" : "text-rose-400";
  return val <= 0.1 ? "text-emerald-400" : val <= 0.25 ? "text-amber-300" : "text-rose-400";
}

export default async function RetentionPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();
  const range = { fromMs: filter.fromMs, toMs: filter.toMs, service: filter.service };

  const pages = store.getPageMetrics(range);
  const cohorts = store.getRetentionCohorts(range);
  const impact = store.getImpactCorrelation(range);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">
          Pages & User Retention
        </h1>
        <p className="mt-1 text-sm text-[#8b9bb4]">
          Core Web Vitals (p75), bounce/exit timing, Day-N cohort retention, and how latency or errors impact repeat visits.
        </p>
      </div>

      {/* Impact correlation charts */}
      <section className="grid gap-5 lg:grid-cols-2">
        <div className="td-card p-5">
          <h2 className="text-sm font-medium text-white">Latency vs. Repeat-Visit Rate</h2>
          <p className="mb-3 text-xs text-[#8b9bb4]">
            Share of visitors active on day D who returned on any later day, by max latency experienced.
          </p>
          <ImpactCorrelationChart buckets={impact} category="latency" />
        </div>
        <div className="td-card p-5">
          <h2 className="text-sm font-medium text-white">Error Exposure vs. Repeat-Visit Rate</h2>
          <p className="mb-3 text-xs text-[#8b9bb4]">
            Visitors encountering 1+ API/JS errors compared against error-free sessions.
          </p>
          <ImpactCorrelationChart buckets={impact} category="errors" />
        </div>
      </section>

      {/* Cohort heatmap matrix */}
      <section className="td-card p-5">
        <div className="mb-3">
          <h2 className="text-sm font-medium text-white">Retention Cohort Matrix</h2>
          <p className="text-xs text-[#8b9bb4]">
            Cohort Day D = visitors seen for the first time on UTC date D. Dashed cells (`—`) have not matured yet.
          </p>
        </div>
        <CohortMatrix cohorts={cohorts} />
      </section>

      {/* Page performance & Web Vitals */}
      <section className="td-card overflow-hidden">
        <div className="border-b border-[#1e2a3d] px-5 py-3.5">
          <h2 className="text-sm font-medium text-white">Page Performance & Web Vitals (p75)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1e2a3d] bg-[#0c121c] text-[11px] font-medium tracking-wide text-[#8b9bb4] uppercase">
              <tr>
                <th className="px-4 py-2.5">Path</th>
                <th className="px-3 py-2.5 text-right">Views</th>
                <th className="px-3 py-2.5 text-right">Exits</th>
                <th className="px-3 py-2.5 text-right">Bounce %</th>
                <th className="px-3 py-2.5 text-right">Avg Time</th>
                <th className="px-3 py-2.5 text-right">LCP p75</th>
                <th className="px-3 py-2.5 text-right">INP p75</th>
                <th className="px-4 py-2.5 text-right">CLS p75</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182233]">
              {pages.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-[#7387a4]">
                    No page view or Web Vital events recorded in this window.
                  </td>
                </tr>
              ) : (
                pages.map((p) => (
                  <tr key={p.path} className="hover:bg-[#141e2e]">
                    <td className="px-4 py-3 font-mono text-[#e6edf7]">{p.path}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#cbd8eb]">
                      {p.views}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#9cb0cc]">
                      {p.exits}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#d6e0f0]">
                      {formatPercent(p.bounceRate)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#9cb0cc]">
                      {formatMs(p.avgDurationMs)}
                    </td>
                    <td className={`px-3 py-3 text-right font-mono tabular-nums ${vitalTone("LCP", p.lcpP75)}`}>
                      {formatMs(p.lcpP75)}
                    </td>
                    <td className={`px-3 py-3 text-right font-mono tabular-nums ${vitalTone("INP", p.inpP75)}`}>
                      {formatMs(p.inpP75)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums ${vitalTone("CLS", p.clsP75)}`}>
                      {p.clsP75 !== null ? p.clsP75.toFixed(3) : "—"}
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
