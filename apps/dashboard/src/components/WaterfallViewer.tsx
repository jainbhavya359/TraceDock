"use client";

import { useMemo, useState } from "react";
import { formatMs } from "@/lib/params";
import type { TraceSpanNode, TraceWaterfall } from "@/lib/storage/types";

const KIND_STYLES: Record<string, { bar: string; pill: string; label: string }> = {
  http: { bar: "bg-[#5b9cf6]", pill: "td-pill td-pill-violet", label: "HTTP" },
  db: { bar: "bg-[#34d399]", pill: "td-pill td-pill-lime", label: "DB" },
  external: { bar: "bg-[#38bdf8]", pill: "td-pill td-pill-muted", label: "EXT" },
  internal: { bar: "bg-[#f59e0b]", pill: "td-pill td-pill-orange", label: "APP" }
};

interface OrderedSpan extends TraceSpanNode {
  depth: number;
}

function orderByTree(spans: TraceSpanNode[]): OrderedSpan[] {
  const byParent = new Map<string, TraceSpanNode[]>();
  const spanIds = new Set(spans.map((s) => s.spanId));
  const roots: TraceSpanNode[] = [];
  for (const s of spans) {
    if (!s.parentSpanId || !spanIds.has(s.parentSpanId)) roots.push(s);
    else {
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
  const [filterKind, setFilterKind] = useState<"all" | "http" | "db" | "external" | "internal" | "error">("all");
  const [selected, setSelected] = useState<TraceSpanNode | null>(ordered[0] ?? null);
  const total = Math.max(1, trace.totalDurationMs);

  const visible = useMemo(() => {
    if (filterKind === "all") return ordered;
    if (filterKind === "error") return ordered.filter((s) => s.status === "error");
    return ordered.filter((s) => s.kind === filterKind);
  }, [ordered, filterKind]);

  const errorCount = useMemo(() => ordered.filter((s) => s.status === "error").length, [ordered]);

  return (
    <div className="space-y-4">
      <div className="inline-flex flex-wrap rounded-full border border-[#23232c] bg-[#15151a] p-0.5">
        {(
          [
            { id: "all", label: `All (${ordered.length})` },
            { id: "http", label: "HTTP" },
            { id: "db", label: "DB" },
            { id: "external", label: "External" },
            { id: "internal", label: "App" },
            { id: "error", label: `Errors (${errorCount})` }
          ] as const
        ).map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setFilterKind(chip.id)}
            className={`rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer ${
              filterKind === chip.id ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]" : "text-[#9c9ca8]"
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="td-card overflow-hidden lg:col-span-8">
          <div className="grid grid-cols-12 items-center border-b border-[#1e1e26] bg-[#0e0e12] px-4 py-2.5 font-mono text-[10px] text-[#787886] uppercase">
            <div className="col-span-5">Span</div>
            <div className="col-span-5 flex justify-between pr-2">
              <span>0ms</span>
              <span>{formatMs(total * 0.5)}</span>
              <span>{formatMs(total)}</span>
            </div>
            <div className="col-span-2 text-right">Time</div>
          </div>

          <div className="divide-y divide-[#181820]">
            {visible.map((span) => {
              const leftPct = Math.min(100, (span.offsetMs / total) * 100);
              const widthPct = Math.max(2, Math.min(100 - leftPct, (span.durationMs / total) * 100));
              const style = KIND_STYLES[span.kind] ?? KIND_STYLES.internal!;
              const isError = span.status === "error";
              const isSelected = selected?.eventId === span.eventId;

              return (
                <button
                  key={span.eventId}
                  type="button"
                  onClick={() => setSelected(span)}
                  className={`grid w-full grid-cols-12 items-center px-4 py-2.5 text-left transition-colors cursor-pointer ${
                    isSelected ? "bg-[#5b9cf6]/10" : "hover:bg-[#16161b]"
                  }`}
                >
                  <div
                    className="col-span-5 flex min-w-0 items-center gap-2 pr-2"
                    style={{ paddingLeft: `${Math.min(span.depth, 5) * 14}px` }}
                  >
                    <span className={`${style.pill} shrink-0 text-[9px] px-2 py-0.5`}>{style.label}</span>
                    <span className={`truncate font-mono text-[12px] ${isError ? "text-[#fca5a5]" : "text-[#e4e4ea]"}`}>
                      {span.name}
                    </span>
                  </div>
                  <div className="col-span-5 pr-2">
                    <div className="relative h-2.5 w-full rounded-full bg-[#1f1f28]">
                      <div
                        className={`absolute inset-y-0 rounded-full ${isError ? "bg-[#f87171]" : style.bar}`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                  <div className={`col-span-2 text-right font-mono text-[11px] tabular-nums ${isError ? "text-[#fca5a5]" : "text-white"}`}>
                    {formatMs(span.durationMs)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <aside className="td-card h-fit space-y-4 p-5 lg:col-span-4">
          <div className="text-[11px] font-semibold tracking-wider text-[#787886] uppercase">
            Span Inspector
          </div>
          {selected ? (
            <div className="space-y-3 text-xs">
              <div className="break-all font-mono text-[13px] font-semibold text-white">
                {selected.name}
              </div>

              <div className="rounded-xl border border-[#23232c] bg-[#16161b] p-3.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[#9c9ca8]">Share of trace</span>
                  <span className="text-[20px] font-bold text-[#5b9cf6] tabular-nums">
                    {Math.round((selected.durationMs / total) * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#24242f]">
                  <div
                    className={`h-full rounded-full ${selected.status === "error" ? "bg-[#f87171]" : "bg-[#5b9cf6]"}`}
                    style={{ width: `${Math.min(100, Math.max(3, (selected.durationMs / total) * 100))}%` }}
                  />
                </div>
                <div className="mt-2 flex justify-between font-mono text-[10px] text-[#787886] tabular-nums">
                  <span>{formatMs(selected.durationMs)}</span>
                  <span>+{formatMs(selected.offsetMs)}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 font-mono">
                <div className="rounded-xl border border-[#23232c] bg-[#16161b] p-3">
                  <div className="text-[10px] text-[#787886]">Kind</div>
                  <div className="mt-0.5 uppercase text-white">{selected.kind}</div>
                </div>
                <div className="rounded-xl border border-[#23232c] bg-[#16161b] p-3">
                  <div className="text-[10px] text-[#787886]">Status</div>
                  <div className={`mt-0.5 uppercase ${selected.status === "error" ? "text-[#fca5a5]" : "text-[#34d399]"}`}>
                    {selected.status}
                  </div>
                </div>
              </div>

              {selected.dbCollection || selected.dbOperation ? (
                <div className="rounded-xl border border-[#34d399]/25 bg-[#34d399]/10 p-3 font-mono text-[#6ee7b7]">
                  {selected.dbSystem ?? "db"} · {selected.dbCollection ?? "—"}.{selected.dbOperation ?? "query"}
                </div>
              ) : null}

              {selected.errorMessage ? (
                <div className="rounded-xl border border-[#f87171]/35 bg-[#f87171]/12 p-3 font-mono text-[#fca5a5]">
                  {selected.errorMessage}
                </div>
              ) : null}

              <div className="space-y-1 border-t border-[#1f1f28] pt-3 font-mono text-[10px] text-[#656572]">
                <div>span_id: {selected.spanId}</div>
                {selected.parentSpanId ? <div>parent: {selected.parentSpanId}</div> : null}
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
