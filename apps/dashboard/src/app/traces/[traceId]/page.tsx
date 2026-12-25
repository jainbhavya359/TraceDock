import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { WaterfallViewer } from "@/components/WaterfallViewer";
import { formatMs, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";

export const dynamic = "force-dynamic";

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

  return (
    <div className="space-y-5">
      <div>
        <Link
          href={`/api-performance?${filter.queryString}`}
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to API Performance
        </Link>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">Trace Waterfall</h1>
            <p className="mt-1 font-mono text-xs text-[#8b9bb4]">trace_id: {traceId}</p>
          </div>
          {trace ? (
            <div className="flex items-center gap-3 text-xs">
              <span
                className={`td-badge ${
                  trace.status === "error"
                    ? "bg-rose-500/15 text-rose-300"
                    : "bg-emerald-500/15 text-emerald-300"
                }`}
              >
                {trace.status.toUpperCase()}
              </span>
              <span className="rounded-lg border border-[#1e2a3d] bg-[#0f1622] px-3 py-1.5 font-mono text-[#e6edf7] tabular-nums">
                {formatMs(trace.totalDurationMs)} · {trace.spans.length} spans
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {trace ? (
        <WaterfallViewer trace={trace} />
      ) : (
        <div className="td-card p-10 text-center text-sm text-[#7387a4]">
          No spans found for trace ID <code className="font-mono text-[#cbd8eb]">{traceId}</code>.
        </div>
      )}
    </div>
  );
}
