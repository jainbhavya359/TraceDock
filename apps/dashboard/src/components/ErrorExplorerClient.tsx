"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { ErrorTrendChart } from "@/components/Charts";
import { formatRelative } from "@/lib/params";
import type { ErrorGroupDetail, ErrorGroupSummary } from "@/lib/storage/types";

export function ErrorExplorerClient({
  groups,
  detailsByFp,
  queryString,
  tracesBasePath = "/traces"
}: {
  groups: ErrorGroupSummary[];
  detailsByFp: Record<string, ErrorGroupDetail>;
  queryString: string;
  tracesBasePath?: string;
}) {
  const [sourceFilter, setSourceFilter] = useState<"all" | "server" | "browser">("all");
  const [search, setSearch] = useState("");
  const [evidenceTab, setEvidenceTab] = useState<"stack" | "payload">("stack");

  const totalEvents = useMemo(() => groups.reduce((acc, g) => acc + g.count, 0), [groups]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (sourceFilter !== "all" && g.source !== sourceFilter) return false;
      if (q && !`${g.errorName} ${g.message} ${g.sampleRoute ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [groups, sourceFilter, search]);

  const [selectedFp, setSelectedFp] = useState<string>(groups[0]?.fingerprint ?? "");
  const active = filtered.find((g) => g.fingerprint === selectedFp) ?? filtered[0] ?? null;
  const activeDetail = active ? detailsByFp[active.fingerprint] : undefined;
  const qs = queryString ? `?${queryString}` : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-[#23232c] bg-[#15151a] p-0.5">
            {(["all", "server", "browser"] as const).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                  sourceFilter === src ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]" : "text-[#9c9ca8]"
                }`}
              >
                {src}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 rounded-full border border-[#262630] bg-[#15151a] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-[#656572]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search errors…"
              className="w-44 bg-transparent text-[11px] text-white placeholder-[#656572] outline-none"
            />
          </div>
        </div>
        <span className="font-mono text-[11px] text-[#787886]">
          {filtered.length} / {groups.length} groups
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="td-card p-12 text-center text-xs text-[#656572]">
          No errors captured for this filter.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="td-card h-fit divide-y divide-[#1a1a22] overflow-hidden lg:col-span-5">
            {filtered.map((g) => {
              const selected = active?.fingerprint === g.fingerprint;
              const share = totalEvents > 0 ? Math.round((g.count / totalEvents) * 100) : 0;
              return (
                <button
                  key={g.fingerprint}
                  type="button"
                  onClick={() => setSelectedFp(g.fingerprint)}
                  className={`block w-full border-l-2 px-4 py-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? "border-l-[#5b9cf6] bg-[#5b9cf6]/10"
                      : "border-l-transparent hover:bg-[#16161b]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[12px] font-semibold text-[#fca5a5]">
                          {g.errorName}
                        </span>
                        <span className={`td-pill text-[10px] ${g.source === "server" ? "td-pill-orange" : "td-pill-violet"}`}>
                          {g.source}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[12px] text-[#b4b4c0]">{g.message}</p>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="text-[13px] font-bold text-white">{g.count}</div>
                      <div className="text-[10px] text-[#656572]">{share}%</div>
                    </div>
                  </div>
                  <div className="mt-2 h-1 w-full rounded-full bg-[#22222c]">
                    <div className="h-full rounded-full bg-[#f87171]" style={{ width: `${Math.max(4, share)}%` }} />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="space-y-4 lg:col-span-7">
            {active ? (
              <>
                <div className="td-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`td-pill ${active.source === "server" ? "td-pill-orange" : "td-pill-violet"}`}>
                          {active.source}
                        </span>
                        <span className="font-mono text-[10px] text-[#656572]">
                          fp:{active.fingerprint.slice(0, 10)}
                        </span>
                      </div>
                      <h2 className="mt-2.5 text-[20px] font-semibold text-white">{active.errorName}</h2>
                      <p className="mt-1 break-words text-[13px] text-[#b4b4c0]">{active.message}</p>
                    </div>

                    {active.sampleTraceId ? (
                      <Link
                        href={`${tracesBasePath}/${active.sampleTraceId}${qs}`}
                        className="td-btn-violet inline-flex shrink-0 items-center gap-1.5 px-3.5 py-2 text-[12px] font-semibold"
                      >
                        View trace <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[#1f1f28] pt-4 text-xs">
                    <div>
                      <div className="text-[#787886]">Events</div>
                      <div className="mt-0.5 text-[18px] font-semibold text-white tabular-nums">{active.count}</div>
                    </div>
                    <div>
                      <div className="text-[#787886]">Users</div>
                      <div className="mt-0.5 text-[18px] font-semibold text-white tabular-nums">{active.affectedUsers}</div>
                    </div>
                    <div>
                      <div className="text-[#787886]">Route</div>
                      <div className="mt-1 truncate font-mono text-[12px] text-[#d4d4dc]">
                        {active.sampleRoute ?? "—"}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="td-card p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-[13px] font-medium text-[#e4e4ea]">Daily frequency</h3>
                    <span className="font-mono text-[10px] text-[#656572]">
                      Last seen {formatRelative(active.lastSeenMs)}
                    </span>
                  </div>
                  <ErrorTrendChart trend={activeDetail?.trend ?? []} />
                </div>

                {active.sampleEvent ? (
                  <div className="td-card overflow-hidden">
                    <div className="flex items-center justify-between border-b border-[#1e1e26] bg-[#0e0e12] px-4 py-2.5">
                      <div className="inline-flex rounded-full border border-[#23232c] bg-[#16161b] p-0.5">
                        {active.sampleEvent.stack ? (
                          <button
                            type="button"
                            onClick={() => setEvidenceTab("stack")}
                            className={`rounded-full px-2.5 py-1 text-[10px] font-medium cursor-pointer ${
                              evidenceTab === "stack" ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]" : "text-[#9c9ca8]"
                            }`}
                          >
                            Stack trace
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setEvidenceTab("payload")}
                          className={`rounded-full px-2.5 py-1 text-[10px] font-medium cursor-pointer ${
                            evidenceTab === "payload" || !active.sampleEvent.stack
                              ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]"
                              : "text-[#9c9ca8]"
                          }`}
                        >
                          Redacted JSON
                        </button>
                      </div>
                      <span className="font-mono text-[10px] text-[#656572]">PII stripped</span>
                    </div>
                    <pre className="max-h-72 overflow-auto bg-[#0b0b0f] p-4 font-mono text-[11px] leading-relaxed text-[#d4d4dc]">
                      {evidenceTab === "stack" && active.sampleEvent.stack
                        ? active.sampleEvent.stack
                        : JSON.stringify(active.sampleEvent, null, 2)}
                    </pre>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
