import { notFound } from "next/navigation";
import { ImpactCorrelationChart } from "@/components/Charts";
import { CohortMatrix } from "@/components/CohortMatrix";
import {
  rateCoreVital,
  summarizeImpact,
  summarizeWebVitalsHealth
} from "@/lib/insights";
import { formatMs, formatPercent, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

function vitalPillClass(tone: "good" | "warn" | "danger" | "neutral"): string {
  if (tone === "good") return "td-pill td-pill-lime";
  if (tone === "warn") return "td-pill td-pill-violet";
  if (tone === "danger") return "td-pill td-pill-orange";
  return "td-pill td-pill-muted";
}

export default async function ProjectRetentionPage({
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
  const [pages, cohorts, impact] = await Promise.all([
    store.getPageMetrics(range),
    store.getRetentionCohorts(range),
    store.getImpactCorrelation(range)
  ]);

  const latencySummary = summarizeImpact(impact, "latency");
  const errorSummary = summarizeImpact(impact, "errors");
  const vitalsHealth = summarizeWebVitalsHealth(pages);

  return (
    <div className="space-y-4">
      <div className="pb-1">
        <h1 className="text-[24px] font-semibold tracking-tight text-white">
          Users & Pages <span className="font-normal text-[#656572]">({pages.length})</span>
        </h1>
        <p className="text-[13px] text-[#858594]">
          Retention cohorts, impact correlation, and Core Web Vitals for {project.name} · Last {filter.rangeKey}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="td-card p-5">
          <div className="text-[12px] text-[#9c9ca8]">Good Web Vitals</div>
          <div className="mt-2 text-[32px] leading-none font-semibold text-[#34d399] tabular-nums">
            {vitalsHealth.good}
          </div>
        </div>
        <div className="td-card p-5">
          <div className="text-[12px] text-[#9c9ca8]">Needs Improvement</div>
          <div className="mt-2 text-[32px] leading-none font-semibold text-[#5b9cf6] tabular-nums">
            {vitalsHealth.needsWork}
          </div>
        </div>
        <div className="td-card p-5">
          <div className="text-[12px] text-[#9c9ca8]">Poor Web Vitals</div>
          <div className="mt-2 text-[32px] leading-none font-semibold text-[#fca5a5] tabular-nums">
            {vitalsHealth.poor}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="td-card p-5">
          <span className="td-pill td-pill-violet">Latency vs. retention</span>
          <h2 className="mt-3 text-[16px] font-semibold text-white">{latencySummary.headline}</h2>
          <p className="mt-1 mb-4 text-[12px] text-[#858594]">{latencySummary.detail}</p>
          <ImpactCorrelationChart buckets={impact} category="latency" />
        </section>

        <section className="td-card p-5">
          <span className="td-pill td-pill-orange">Errors vs. retention</span>
          <h2 className="mt-3 text-[16px] font-semibold text-white">{errorSummary.headline}</h2>
          <p className="mt-1 mb-4 text-[12px] text-[#858594]">{errorSummary.detail}</p>
          <ImpactCorrelationChart buckets={impact} category="errors" />
        </section>
      </div>

      <section className="td-card p-5">
        <h2 className="text-[15px] font-semibold text-white">Cohort Retention Matrix</h2>
        <p className="mt-0.5 mb-4 text-[12px] text-[#858594]">
          Visitors grouped by their first UTC visit day in {project.name}.
        </p>
        <CohortMatrix cohorts={cohorts} />
      </section>

      <section className="td-card overflow-hidden">
        <div className="border-b border-[#1e1e26] px-5 py-3.5">
          <h2 className="text-[14px] font-medium text-[#e4e4ea]">Pages & Core Web Vitals (p75)</h2>
        </div>
        {pages.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#656572]">
            No page views recorded for {project.name} yet.
          </div>
        ) : (
          <div className="divide-y divide-[#191921]">
            {pages.map((p) => {
              const lcp = rateCoreVital("LCP", p.lcpP75);
              const inp = rateCoreVital("INP", p.inpP75);
              const cls = rateCoreVital("CLS", p.clsP75);
              return (
                <div key={p.path} className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-[#16161b]">
                  <div>
                    <div className="font-mono text-[13px] font-medium text-white">{p.path}</div>
                    <div className="mt-0.5 text-[11px] text-[#787886]">
                      {p.views} views · {p.exits} exits · {formatPercent(p.bounceRate)} bounce
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 font-mono tabular-nums">
                    <span className={vitalPillClass(lcp.tone)}>LCP {formatMs(p.lcpP75)}</span>
                    <span className={vitalPillClass(inp.tone)}>INP {formatMs(p.inpP75)}</span>
                    <span className={vitalPillClass(cls.tone)}>
                      CLS {p.clsP75 !== null ? p.clsP75.toFixed(3) : "—"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
