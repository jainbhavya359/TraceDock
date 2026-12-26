import { ImpactCorrelationChart } from "@/components/Charts";
import { CohortMatrix } from "@/components/CohortMatrix";
import {
  rateCoreVital,
  summarizeImpact,
  summarizeWebVitalsHealth
} from "@/lib/insights";
import { formatMs, formatPercent, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

function vitalPillClass(tone: "good" | "warn" | "danger" | "neutral"): string {
  if (tone === "good") return "td-pill td-pill-good";
  if (tone === "warn") return "td-pill td-pill-warn";
  if (tone === "danger") return "td-pill td-pill-blush";
  return "td-pill td-pill-muted";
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

  const latencySummary = summarizeImpact(impact, "latency");
  const errorSummary = summarizeImpact(impact, "errors");
  const vitalsHealth = summarizeWebVitalsHealth(pages);

  return (
    <div className="space-y-6">
      <header className="pt-1">
        <p className="text-[14px] font-medium text-[#6d6960]">
          Product impact & Core Web Vitals · Last {filter.rangeKey}
        </p>
        <h1 className="mt-1 text-[34px] leading-[1.08] font-bold tracking-tight text-[#141210] md:text-[40px]">
          Retention & Pages{" "}
          <span className="font-medium text-[#8a867e]">({pages.length})</span>
        </h1>
      </header>

      {/* 3 Squircle Vitals Health Tiles (Image 2 quick-action rhythm!) */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-[26px] bg-[#d9efe7] p-5 text-[#134e3b]">
          <div className="text-[12px] font-semibold">Good Web Vitals</div>
          <div className="mt-2 text-[38px] leading-none font-bold tabular-nums">
            {vitalsHealth.good}
          </div>
          <div className="mt-1.5 text-[12px] opacity-80">Meeting Google thresholds</div>
        </div>

        <div className="td-card p-5">
          <div className="text-[12px] font-semibold text-[#6d6960]">Needs improvement</div>
          <div className="mt-2 text-[38px] leading-none font-bold text-[#a86408] tabular-nums">
            {vitalsHealth.needsWork}
          </div>
          <div className="mt-1.5 text-[12px] text-[#8a867e]">Room to optimize p75</div>
        </div>

        <div className="rounded-[26px] bg-[#f0b0a1] p-5 text-[#141210]">
          <div className="text-[12px] font-semibold text-[#5c1e14]">Poor Web Vitals</div>
          <div className="mt-2 text-[38px] leading-none font-bold tabular-nums">
            {vitalsHealth.poor}
          </div>
          <div className="mt-1.5 text-[12px] text-[#5c1e14]">Priority frontend fixes</div>
        </div>
      </section>

      {/* Impact Correlation Cards */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="td-card p-6">
          <span className="td-pill td-pill-periwinkle">Latency vs. retention</span>
          <h2 className="mt-3 text-[19px] font-bold tracking-tight text-[#141210]">
            {latencySummary.headline}
          </h2>
          <p className="mt-1 mb-4 text-[13px] text-[#6d6960]">{latencySummary.detail}</p>
          <ImpactCorrelationChart buckets={impact} category="latency" />
        </div>

        <div className="td-card p-6">
          <span className="td-pill td-pill-blush">Errors vs. retention</span>
          <h2 className="mt-3 text-[19px] font-bold tracking-tight text-[#141210]">
            {errorSummary.headline}
          </h2>
          <p className="mt-1 mb-4 text-[13px] text-[#6d6960]">{errorSummary.detail}</p>
          <ImpactCorrelationChart buckets={impact} category="errors" />
        </div>
      </section>

      {/* Cohort Heatmap */}
      <section className="td-card p-6">
        <div className="mb-4">
          <h2 className="text-[19px] font-bold tracking-tight text-[#141210]">
            Cohort retention matrix
          </h2>
          <p className="mt-1 text-[13px] text-[#6d6960]">
            Each row groups visitors by their first-ever UTC visit day. Read across to see how many returned 1, 3, 7, 14, or 30 days later.
          </p>
        </div>
        <CohortMatrix cohorts={cohorts} />
      </section>

      {/* Page Performance & Web Vitals List (Image 1 rounded rows) */}
      <section className="td-card p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[19px] font-bold tracking-tight text-[#141210]">
              Pages & Core Web Vitals (p75)
            </h2>
            <p className="mt-0.5 text-[12px] text-[#6d6960]">
              LCP ≤ 2.5s · INP ≤ 200ms · CLS ≤ 0.100 represent a healthy experience for 75% of visits.
            </p>
          </div>
        </div>

        {pages.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8a867e]">
            No page view or Web Vital events recorded in this window.
          </div>
        ) : (
          <div className="space-y-2.5">
            {pages.map((p) => {
              const lcp = rateCoreVital("LCP", p.lcpP75);
              const inp = rateCoreVital("INP", p.inpP75);
              const cls = rateCoreVital("CLS", p.clsP75);

              return (
                <div
                  key={p.path}
                  className="td-row flex flex-wrap items-center justify-between gap-4 p-4"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[14px] font-semibold text-[#141210]">
                      {p.path}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#6d6960]">
                      <span>{p.views.toLocaleString()} views</span>
                      <span>·</span>
                      <span>{p.exits.toLocaleString()} exits</span>
                      <span>·</span>
                      <span>{formatPercent(p.bounceRate)} bounce</span>
                      <span>·</span>
                      <span>avg {formatMs(p.avgDurationMs)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                    <span className={vitalPillClass(lcp.tone)}>
                      LCP {formatMs(p.lcpP75)}
                    </span>
                    <span className={vitalPillClass(inp.tone)}>
                      INP {formatMs(p.inpP75)}
                    </span>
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
