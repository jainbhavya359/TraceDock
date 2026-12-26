import Link from "next/link";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { WaterfallViewer } from "@/components/WaterfallViewer";
import { summarizeTraceComposition } from "@/lib/insights";
import { formatMs, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

const LAYER_COLORS: Record<string, string> = {
  db: "bg-[#1c7c5e]",
  external: "bg-[#5f67d6]",
  internal: "bg-[#f5ec2b]",
  http: "bg-[#141210]"
};

export default async function TraceDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ traceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { traceId } = await params;
  const filter = parseDashboardFilter(await searchParams);
  const trace = getRuntime().store.getTrace(traceId);

  const rootSpan = trace?.spans.find((s) => s.kind === "http") ?? trace?.spans[0] ?? null;
  const composition = trace ? summarizeTraceComposition(trace) : null;

  return (
    <div className="space-y-6">
      <div className="pt-1">
        <Link
          href={`/api-performance?${filter.queryString}`}
          className="inline-flex items-center gap-2 rounded-full bg-[#faf9f5] px-3.5 py-2 text-[12px] font-semibold text-[#141210] transition-colors hover:bg-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to traces
        </Link>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[12px] text-[#6d6960]">
              trace_id · {traceId}
              {trace ? ` · ${trace.service}` : ""}
            </p>
            <h1 className="mt-1 text-[28px] leading-tight font-bold tracking-tight text-[#141210] md:text-[34px]">
              {rootSpan
                ? `${rootSpan.httpMethod ?? ""} ${rootSpan.route ?? rootSpan.name}`
                : "Request Trace"}
            </h1>
          </div>

          {trace ? (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`td-pill ${
                  trace.status === "error" ? "td-pill-blush" : "td-pill-good"
                }`}
              >
                {trace.status}
              </span>
              <span className="td-pill td-pill-dark font-mono tabular-nums">
                {formatMs(trace.totalDurationMs)} · {trace.spans.length} spans
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Layer Composition + Auto-Detected N+1 Card */}
      {trace && composition ? (
        <section className="grid gap-5 lg:grid-cols-12">
          <div className="td-card p-6 lg:col-span-7">
            <h2 className="text-[16px] font-bold text-[#141210]">Where the time went</h2>
            <div className="mt-4 flex h-4 w-full overflow-hidden rounded-full bg-[#ecebe4]">
              {composition.layerShares.map((layer) => (
                <div
                  key={layer.kind}
                  className={LAYER_COLORS[layer.kind] ?? "bg-[#141210]"}
                  style={{ width: `${Math.max(3, layer.sharePct)}%` }}
                  title={`${layer.label}: ${formatMs(layer.totalMs)} (${layer.sharePct}%)`}
                />
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {composition.layerShares.map((layer) => (
                <span
                  key={layer.kind}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#f2f1eb] px-3 py-1 text-[12px] font-medium text-[#141210]"
                >
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${LAYER_COLORS[layer.kind] ?? "bg-[#141210]"}`}
                  />
                  {layer.label} · {layer.sharePct}% ({formatMs(layer.totalMs)})
                </span>
              ))}
            </div>
          </div>

          <div
            className={`flex items-start gap-3.5 rounded-[26px] p-6 lg:col-span-5 ${
              composition.nPlusOneWarning
                ? "bg-[#f0b0a1] text-[#141210]"
                : "bg-[#f5ec2b] text-[#141210]"
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#141210] text-[#faf9f5]">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div>
              {composition.nPlusOneWarning ? (
                <>
                  <div className="text-[15px] font-bold">Possible N+1 burst</div>
                  <p className="mt-1 text-[12px] leading-relaxed text-[#4f2015]">
                    <code className="rounded bg-white/40 px-1 font-mono">
                      {composition.nPlusOneWarning.name}
                    </code>{" "}
                    ran <strong>{composition.nPlusOneWarning.count}×</strong> ({formatMs(composition.nPlusOneWarning.totalMs)} total). Consider batching this query.
                  </p>
                </>
              ) : composition.slowestSpan ? (
                <>
                  <div className="text-[15px] font-bold">Slowest single span</div>
                  <p className="mt-1 text-[12px] leading-relaxed text-[#3d3a10]">
                    <code className="rounded bg-black/8 px-1 font-mono">
                      {composition.slowestSpan.name}
                    </code>{" "}
                    took <strong>{formatMs(composition.slowestSpan.durationMs)}</strong> (
                    {Math.round(
                      (composition.slowestSpan.durationMs / Math.max(1, trace.totalDurationMs)) *
                        100
                    )}
                    % of this trace).
                  </p>
                </>
              ) : (
                <>
                  <div className="text-[15px] font-bold">Clean execution</div>
                  <p className="mt-1 text-[12px] text-[#3d3a10]">No repeated query bursts detected.</p>
                </>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {trace ? (
        <WaterfallViewer trace={trace} />
      ) : (
        <div className="td-card p-12 text-center text-sm text-[#6d6960]">
          No spans found for trace ID <code className="font-mono text-[#141210]">{traceId}</code>.
        </div>
      )}
    </div>
  );
}
