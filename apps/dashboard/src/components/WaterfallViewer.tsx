"use client";

import { useMemo, useState } from "react";
import { formatMs } from "@/lib/params";
import type { TraceSpanNode, TraceWaterfall } from "@/lib/storage/types";

const KIND_STYLES: Record<string, { bar: string; badge: string; label: string }> = {
  http: {
    bar: "bg-sky-400",
    badge: "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30",
    label: "HTTP"
  },
  db: {
    bar: "bg-emerald-400",
    badge: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30",
    label: "DB"
  },
  external: {
    bar: "bg-violet-400",
    badge: "bg-violet-500/15 text-violet-300 ring-1 ring-violet-500/30",
    label: "EXT"
  },
  internal: {
    bar: "bg-amber-400",
    badge: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30",
    label: "APP"
  }
};

interface OrderedSpan extends TraceSpanNode {
  depth: number;
}

/**
 * Flattens spans into depth-first parent-child order so the waterfall visually
 * communicates which DB query or external call belongs to which handler.
 */
function orderByTree(spans: TraceSpanNode[]): OrderedSpan[] {
  const byParent = new Map<string, TraceSpanNode[]>();
  const spanIds = new Set(spans.map((s) => s.spanId));
  const roots: TraceSpanNode[] = [];

  for (const s of spans) {
    if (!s.parentSpanId || !spanIds.has(s.parentSpanId)) {
      roots.push(s);
    } else {
      const list = byParent.get(s.parentSpanId) ?? [];
      list.push(s);
      byParent.set(s.parentSpanId, list);
    }
  }

  const out: OrderedSpan[] = [];
  const visit = (node: TraceSpanNode, depth: number) => {
    out.push({ ...node, depth });
    const children = byParent.get(node.spanId) ?? [];
    children.sort((a, b) => a.startMs - b.startMs);
    for (const c of children) visit(c, depth + 1);
  };

  roots.sort((a, b) => a.startMs - b.startMs);
  for (const r of roots) visit(r, 0);
  return out;
}

export function WaterfallViewer({ trace }: { trace: TraceWaterfall }) {
  const ordered = useMemo(() => orderByTree(trace.spans), [trace.spans]);
  const [selected, setSelected] = useState<TraceSpanNode | null>(ordered[0] ?? null);
  const total = Math.max(1, trace.totalDurationMs);

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="td-card overflow-hidden lg:col-span-2">
        <div className="grid grid-cols-12 border-b border-[#1e2a3d] bg-[#0c121c] px-4 py-2.5 text-[11px] font-medium tracking-wide text-[#8b9bb4] uppercase">
          <div className="col-span-5">Span</div>
          <div className="col-span-5">Timeline (0 → {formatMs(total)})</div>
          <div className="col-span-2 text-right">Duration</div>
        </div>

        <div className="divide-y divide-[#182233]">
          {ordered.map((span) => {
            const leftPct = Math.min(100, (span.offsetMs / total) * 100);
            const widthPct = Math.max(1.2, Math.min(100 - leftPct, (span.durationMs / total) * 100));
            const style = KIND_STYLES[span.kind] ?? KIND_STYLES.internal!;
            const isError = span.status === "error";
            const isSelected = selected?.eventId === span.eventId;

            return (
              <button
                key={span.eventId}
                type="button"
                onClick={() => setSelected(span)}
                className={`grid w-full grid-cols-12 items-center px-4 py-2.5 text-left transition-colors ${
                  isSelected ? "bg-sky-500/10" : "hover:bg-[#141e2e]"
                }`}
              >
                <div
                  className="col-span-5 flex min-w-0 items-center gap-2 pr-3"
                  style={{ paddingLeft: `${Math.min(span.depth, 5) * 16}px` }}
                >
                  <span className={`td-badge shrink-0 ${style.badge}`}>{style.label}</span>
                  <span
                    className={`truncate font-mono text-xs ${
                      isError ? "text-rose-300" : "text-[#e6edf7]"
                    }`}
                  >
                    {span.name}
                  </span>
                </div>

                <div className="col-span-5 pr-3">
                  <div className="relative h-5 w-full rounded bg-[#0a0f18]">
                    <div
                      className={`absolute top-1 bottom-1 rounded-sm ${
                        isError ? "bg-rose-500" : style.bar
                      }`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${span.name}: ${formatMs(span.durationMs)} (+${formatMs(span.offsetMs)})`}
                    />
                  </div>
                </div>

                <div
                  className={`col-span-2 text-right font-mono text-xs tabular-nums ${
                    isError ? "text-rose-400" : "text-[#b6c6dd]"
                  }`}
                >
                  {formatMs(span.durationMs)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected span inspector */}
      <aside className="td-card h-fit p-5">
        <div className="text-xs font-medium tracking-wide text-[#8b9bb4] uppercase">
          Span Inspector
        </div>
        {selected ? (
          <div className="mt-4 space-y-3 text-xs">
            <div>
              <div className="text-[#7387a4]">Name</div>
              <div className="mt-0.5 break-all font-mono text-sm text-white">{selected.name}</div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[#7387a4]">Kind</div>
                <div className="mt-0.5 uppercase text-[#e6edf7]">{selected.kind}</div>
              </div>
              <div>
                <div className="text-[#7387a4]">Status</div>
                <div
                  className={`mt-0.5 font-medium uppercase ${
                    selected.status === "error" ? "text-rose-400" : "text-emerald-400"
                  }`}
                >
                  {selected.status}
                </div>
              </div>
              <div>
                <div className="text-[#7387a4]">Duration</div>
                <div className="mt-0.5 font-mono text-[#e6edf7] tabular-nums">
                  {formatMs(selected.durationMs)}
                </div>
              </div>
              <div>
                <div className="text-[#7387a4]">Offset</div>
                <div className="mt-0.5 font-mono text-[#e6edf7] tabular-nums">
                  +{formatMs(selected.offsetMs)}
                </div>
              </div>
            </div>

            {selected.httpStatus !== null ? (
              <div>
                <div className="text-[#7387a4]">HTTP Status</div>
                <div className="mt-0.5 font-mono text-[#e6edf7]">
                  {selected.httpMethod ?? ""} {selected.httpStatus}
                </div>
              </div>
            ) : null}

            {selected.dbCollection || selected.dbOperation ? (
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
                <div className="text-[11px] font-medium text-emerald-300">Database Span</div>
                <div className="mt-1 font-mono text-[#e6edf7]">
                  {selected.dbSystem ?? "db"} · {selected.dbCollection ?? "—"}.
                  {selected.dbOperation ?? "query"}
                </div>
              </div>
            ) : null}

            {selected.externalHost ? (
              <div>
                <div className="text-[#7387a4]">External Host</div>
                <div className="mt-0.5 font-mono text-violet-300">{selected.externalHost}</div>
              </div>
            ) : null}

            {selected.errorMessage ? (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                <div className="text-[11px] font-medium text-rose-300">Error</div>
                <div className="mt-1 break-words font-mono text-xs text-rose-200">
                  {selected.errorMessage}
                </div>
                {selected.fingerprint ? (
                  <div className="mt-1.5 text-[11px] text-rose-300/80">
                    fingerprint: <code>{selected.fingerprint}</code>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="border-t border-[#1e2a3d] pt-3 text-[11px] text-[#7387a4]">
              <div>span_id: <code className="text-[#b6c6dd]">{selected.spanId}</code></div>
              {selected.parentSpanId ? (
                <div className="mt-1">
                  parent: <code className="text-[#b6c6dd]">{selected.parentSpanId}</code>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-[#7387a4]">Click a span row to inspect details.</p>
        )}
      </aside>
    </div>
  );
}
