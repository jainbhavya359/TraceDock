"use client";

import { useMemo, useState } from "react";
import { formatMs } from "@/lib/params";
import type { TraceSpanNode, TraceWaterfall } from "@/lib/storage/types";

const KIND_STYLES: Record<string, { bar: string; pill: string; label: string }> = {
  http: { bar: "bg-[#141210]", pill: "td-pill td-pill-dark", label: "HTTP" },
  db: { bar: "bg-[#1c7c5e]", pill: "td-pill td-pill-good", label: "DB" },
  external: { bar: "bg-[#5f67d6]", pill: "td-pill td-pill-periwinkle", label: "EXT" },
  internal: { bar: "bg-[#f5ec2b]", pill: "td-pill td-pill-yellow", label: "APP" }
};

interface OrderedSpan extends TraceSpanNode {
  depth: number;
}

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
  const [filterKind, setFilterKind] = useState<
    "all" | "http" | "db" | "external" | "internal" | "error"
  >("all");
  const [selected, setSelected] = useState<TraceSpanNode | null>(ordered[0] ?? null);
  const total = Math.max(1, trace.totalDurationMs);

  const visible = useMemo(() => {
    if (filterKind === "all") return ordered;
    if (filterKind === "error") return ordered.filter((s) => s.status === "error");
    return ordered.filter((s) => s.kind === filterKind);
  }, [ordered, filterKind]);

  const errorCount = useMemo(
    () => ordered.filter((s) => s.status === "error").length,
    [ordered]
  );

  return (
    <div className="space-y-4">
      {/* Pill filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-full bg-[#faf9f5] p-1 shadow-[0_1px_2px_rgba(20,18,16,0.04)]">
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
              className={`rounded-full px-3 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                filterKind === chip.id
                  ? "bg-[#141210] text-[#faf9f5]"
                  : "text-[#5c5952] hover:text-[#141210]"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <span className="text-[12px] text-[#6d6960]">Select a span to inspect details</span>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Timeline card */}
        <div className="td-card p-4 lg:col-span-8">
          <div className="grid grid-cols-12 items-center px-3 pb-3 font-mono text-[10px] font-medium text-[#8a867e] uppercase">
            <div className="col-span-5">Span</div>
            <div className="col-span-5 flex justify-between pr-2">
              <span>0ms</span>
              <span>{formatMs(total * 0.5)}</span>
              <span>{formatMs(total)}</span>
            </div>
            <div className="col-span-2 text-right">Time</div>
          </div>

          <div className="space-y-1.5">
            {visible.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#8a867e]">
                No spans match this filter.
              </div>
            ) : (
              visible.map((span) => {
                const leftPct = Math.min(100, (span.offsetMs / total) * 100);
                const widthPct = Math.max(
                  2,
                  Math.min(100 - leftPct, (span.durationMs / total) * 100)
                );
                const style = KIND_STYLES[span.kind] ?? KIND_STYLES.internal!;
                const isError = span.status === "error";
                const isSelected = selected?.eventId === span.eventId;

                return (
                  <button
                    key={span.eventId}
                    type="button"
                    onClick={() => setSelected(span)}
                    className={`grid w-full grid-cols-12 items-center rounded-2xl px-3 py-2.5 text-left transition-all cursor-pointer ${
                      isSelected
                        ? "bg-[#dcdef5]"
                        : "bg-[#f2f1eb] hover:bg-[#e8e6de]"
                    }`}
                  >
                    <div
                      className="col-span-5 flex min-w-0 items-center gap-2 pr-2"
                      style={{ paddingLeft: `${Math.min(span.depth, 5) * 12}px` }}
                    >
                      <span className={`${style.pill} shrink-0 text-[9px] px-2 py-0.5`}>
                        {style.label}
                      </span>
                      <span
                        className={`truncate font-mono text-[12px] font-medium ${
                          isError ? "text-[#b42318]" : "text-[#141210]"
                        }`}
                      >
                        {span.name}
                      </span>
                    </div>

                    <div className="col-span-5 pr-2">
                      <div className="relative h-3 w-full rounded-full bg-black/6">
                        <div
                          className={`absolute inset-y-0 rounded-full ${
                            isError ? "bg-[#b42318]" : style.bar
                          }`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          title={`${span.name}: ${formatMs(span.durationMs)} (+${formatMs(span.offsetMs)})`}
                        />
                      </div>
                    </div>

                    <div
                      className={`col-span-2 text-right font-mono text-[11px] font-bold tabular-nums ${
                        isError ? "text-[#b42318]" : "text-[#141210]"
                      }`}
                    >
                      {formatMs(span.durationMs)}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Obsidian Inspector Panel */}
        <aside className="td-obsidian-card h-fit p-6 lg:col-span-4">
          <div className="text-[11px] font-semibold tracking-wide text-[#a6a098] uppercase">
            Span Inspector
          </div>
          {selected ? (
            <div className="mt-3 space-y-4 text-[12px]">
              <div className="break-all font-mono text-[14px] font-semibold text-[#f7f5f0]">
                {selected.name}
              </div>

              <div className="rounded-2xl bg-white/8 p-4">
                <div className="flex items-baseline justify-between">
                  <span className="text-[#b7b1a8]">Share of trace</span>
                  <span className="text-[24px] font-bold text-[#f5ec2b] tabular-nums">
                    {Math.round((selected.durationMs / total) * 100)}%
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/12">
                  <div
                    className={`h-full rounded-full ${
                      selected.status === "error" ? "bg-[#ff7a6b]" : "bg-[#f5ec2b]"
                    }`}
                    style={{
                      width: `${Math.min(100, Math.max(3, (selected.durationMs / total) * 100))}%`
                    }}
                  />
                </div>
                <div className="mt-2 flex justify-between font-mono text-[11px] text-[#b7b1a8] tabular-nums">
                  <span>{formatMs(selected.durationMs)}</span>
                  <span>+{formatMs(selected.offsetMs)} offset</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-white/6 p-3">
                  <div className="text-[10px] text-[#9b958c] uppercase">Kind</div>
                  <div className="mt-0.5 font-mono font-semibold uppercase text-[#f7f5f0]">
                    {selected.kind}
                  </div>
                </div>
                <div className="rounded-2xl bg-white/6 p-3">
                  <div className="text-[10px] text-[#9b958c] uppercase">Status</div>
                  <div
                    className={`mt-0.5 font-mono font-semibold uppercase ${
                      selected.status === "error" ? "text-[#ff8a7a]" : "text-[#6ed4b2]"
                    }`}
                  >
                    {selected.status}
                  </div>
                </div>
              </div>

              {selected.dbCollection || selected.dbOperation ? (
                <div className="rounded-2xl bg-[#1c7c5e]/25 p-3.5 text-[#c7f2e4]">
                  <div className="text-[10px] font-semibold uppercase opacity-80">Database</div>
                  <div className="mt-1 font-mono text-[12px]">
                    {selected.dbSystem ?? "db"} · {selected.dbCollection ?? "—"}.
                    {selected.dbOperation ?? "query"}
                  </div>
                </div>
              ) : null}

              {selected.externalHost ? (
                <div className="rounded-2xl bg-[#dcdef5]/15 p-3.5 text-[#dcdef5]">
                  <div className="text-[10px] font-semibold uppercase opacity-80">External host</div>
                  <div className="mt-1 font-mono text-[12px]">{selected.externalHost}</div>
                </div>
              ) : null}

              {selected.errorMessage ? (
                <div className="rounded-2xl bg-[#f0b0a1] p-3.5 text-[#141210]">
                  <div className="text-[10px] font-bold uppercase text-[#6a1f14]">Failure</div>
                  <div className="mt-1 break-words font-mono text-[12px]">
                    {selected.errorMessage}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1 border-t border-white/10 pt-3 font-mono text-[10px] text-[#9b958c]">
                <div>span: {selected.spanId}</div>
                {selected.parentSpanId ? <div>parent: {selected.parentSpanId}</div> : null}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-[#a6a098]">Select a span row to inspect details.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
