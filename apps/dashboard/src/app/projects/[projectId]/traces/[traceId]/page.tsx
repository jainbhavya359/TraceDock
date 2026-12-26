import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { WaterfallViewer } from "@/components/WaterfallViewer";
import { summarizeTraceComposition } from "@/lib/insights";
import { formatMs, parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const LAYER_COLORS: Record<string, string> = {
  db: "bg-[#34d399]",
  external: "bg-[#38bdf8]",
  internal: "bg-[#f59e0b]",
  http: "bg-[#5b9cf6]"
};

export default async function ProjectTraceDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ projectId: string; traceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { projectId, traceId } = await params;
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();

  const project = await store.findProjectByIdForOwner(projectId, user.id);
  if (!project) notFound();

  const trace = await store.getTrace(traceId, project.id);
  const rootSpan = trace?.spans.find((s) => s.kind === "http") ?? trace?.spans[0] ?? null;
  const composition = trace ? summarizeTraceComposition(trace) : null;
  const rangeQs = filter.rangeKey !== "7d" ? `?range=${filter.rangeKey}` : "";

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <Link
          href={`/projects/${project.id}/traces${rangeQs}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#262630] bg-[#15151a] px-3 py-1.5 text-[12px] font-medium text-[#b4b4c0] hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to traces
        </Link>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] text-[#787886]">trace_id · {traceId}</p>
            <h1 className="mt-1 text-[24px] font-semibold tracking-tight text-white">
              {rootSpan ? `${rootSpan.httpMethod ?? ""} ${rootSpan.route ?? rootSpan.name}` : "Request Trace"}
            </h1>
          </div>
          {trace ? (
            <div className="flex items-center gap-2">
              <span className={`td-pill ${trace.status === "error" ? "td-pill-orange" : "td-pill-lime"}`}>
                {trace.status}
              </span>
              <span className="td-pill td-pill-violet font-mono tabular-nums">
                {formatMs(trace.totalDurationMs)} · {trace.spans.length} spans
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {trace && composition ? (
        <section className="grid gap-4 lg:grid-cols-12">
          <div className="td-card p-5 lg:col-span-7">
            <h2 className="text-[13px] font-medium text-[#e4e4ea]">Where the time went</h2>
            <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-[#1f1f28]">
              {composition.layerShares.map((layer) => (
                <div
                  key={layer.kind}
                  className={LAYER_COLORS[layer.kind] ?? "bg-[#5b9cf6]"}
                  style={{ width: `${Math.max(3, layer.sharePct)}%` }}
                />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 font-mono text-[11px] text-[#b4b4c0]">
              {composition.layerShares.map((layer) => (
                <span key={layer.kind} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${LAYER_COLORS[layer.kind] ?? "bg-[#5b9cf6]"}`} />
                  {layer.label} {layer.sharePct}% ({formatMs(layer.totalMs)})
                </span>
              ))}
            </div>
          </div>

          <div
            className={`td-card flex items-start gap-3 p-5 lg:col-span-5 ${
              composition.nPlusOneWarning
                ? "border-[#f87171]/40 bg-[#f87171]/10"
                : "border-[#5b9cf6]/35 bg-[#5b9cf6]/10"
            }`}
          >
            <AlertTriangle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                composition.nPlusOneWarning ? "text-[#fca5a5]" : "text-[#5b9cf6]"
              }`}
            />
            <div className="text-[12px]">
              {composition.nPlusOneWarning ? (
                <>
                  <div className="font-semibold text-[#fca5a5]">Possible N+1 burst</div>
                  <p className="mt-1 text-[#c4c4d0]">
                    <code className="text-white">{composition.nPlusOneWarning.name}</code> ran{" "}
                    <strong>{composition.nPlusOneWarning.count}×</strong> ({formatMs(composition.nPlusOneWarning.totalMs)}).
                  </p>
                </>
              ) : composition.slowestSpan ? (
                <>
                  <div className="font-semibold text-[#5b9cf6]">Slowest span</div>
                  <p className="mt-1 text-[#c4c4d0]">
                    <code className="text-white">{composition.slowestSpan.name}</code> took{" "}
                    <strong>{formatMs(composition.slowestSpan.durationMs)}</strong>.
                  </p>
                </>
              ) : (
                <div className="font-semibold text-[#34d399]">Clean execution</div>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {trace ? (
        <WaterfallViewer trace={trace} />
      ) : (
        <div className="td-card p-12 text-center text-xs text-[#656572]">
          Trace not found in {project.name}.
        </div>
      )}
    </div>
  );
}
