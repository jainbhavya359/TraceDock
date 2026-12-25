"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { ErrorTrendChart } from "@/components/Charts";
import { formatRelative } from "@/lib/params";
import type { ErrorGroupDetail, ErrorGroupSummary } from "@/lib/storage/types";

export function ErrorExplorerClient({
  groups,
  detailsByFp
}: {
  groups: ErrorGroupSummary[];
  detailsByFp: Record<string, ErrorGroupDetail>;
}) {
  const [sourceFilter, setSourceFilter] = useState<"all" | "server" | "browser">("all");
  const filtered = useMemo(
    () => (sourceFilter === "all" ? groups : groups.filter((g) => g.source === sourceFilter)),
    [groups, sourceFilter]
  );

  const [selectedFp, setSelectedFp] = useState<string>(groups[0]?.fingerprint ?? "");
  const active =
    filtered.find((g) => g.fingerprint === selectedFp) ?? filtered[0] ?? null;
  const activeDetail = active ? detailsByFp[active.fingerprint] : undefined;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {(["all", "server", "browser"] as const).map((src) => (
          <button
            key={src}
            type="button"
            onClick={() => setSourceFilter(src)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
              sourceFilter === src
                ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                : "border-[#1e2a3d] bg-[#0f1622] text-[#8b9bb4] hover:text-white"
            }`}
          >
            {src}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="td-card p-10 text-center text-sm text-[#7387a4]">
          No errors captured for this filter and time window.
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="td-card divide-y divide-[#182233] overflow-hidden lg:col-span-5">
            {filtered.map((g) => {
              const selected = active?.fingerprint === g.fingerprint;
              return (
                <button
                  key={g.fingerprint}
                  type="button"
                  onClick={() => setSelectedFp(g.fingerprint)}
                  className={`block w-full px-4 py-3.5 text-left transition-colors ${
                    selected ? "bg-sky-500/10" : "hover:bg-[#141e2e]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-rose-400">
                          {g.errorName}
                        </span>
                        <span
                          className={`td-badge ${
                            g.source === "server"
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-violet-500/15 text-violet-300"
                          }`}
                        >
                          {g.source}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-[#d6e0f0]">{g.message}</p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-sm font-semibold text-white">{g.count}</div>
                      <div className="text-[11px] text-[#7387a4]">events</div>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-[#7387a4]">
                    <span>{g.affectedUsers} users</span>
                    <span>{g.affectedSessions} sessions</span>
                    <span>{formatRelative(g.lastSeenMs)}</span>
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
                        <h2 className="font-mono text-base font-semibold text-rose-400">
                          {active.errorName}
                        </h2>
                        <code className="rounded bg-[#141e2e] px-2 py-0.5 text-[11px] text-[#8b9bb4]">
                          {active.fingerprint}
                        </code>
                      </div>
                      <p className="mt-1 break-words text-sm text-white">{active.message}</p>
                    </div>
                    {active.sampleTraceId ? (
                      <Link
                        href={`/traces/${active.sampleTraceId}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                      >
                        View Trace Waterfall
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[#1e2a3d] pt-4 text-xs">
                    <div>
                      <div className="text-[#7387a4]">Occurrences</div>
                      <div className="mt-0.5 text-base font-semibold text-white tabular-nums">
                        {active.count}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#7387a4]">Affected Users</div>
                      <div className="mt-0.5 text-base font-semibold text-white tabular-nums">
                        {active.affectedUsers}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#7387a4]">Route</div>
                      <div className="mt-0.5 truncate font-mono text-xs text-[#d6e0f0]">
                        {active.sampleRoute ?? "—"}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="td-card p-5">
                  <h3 className="mb-3 text-xs font-medium tracking-wide text-[#8b9bb4] uppercase">
                    Occurrence Trend
                  </h3>
                  <ErrorTrendChart trend={activeDetail?.trend ?? []} />
                </div>

                {active.sampleEvent?.stack ? (
                  <div className="td-card p-5">
                    <h3 className="mb-2 text-xs font-medium tracking-wide text-[#8b9bb4] uppercase">
                      Stack Trace
                    </h3>
                    <pre className="max-h-60 overflow-auto rounded-lg bg-[#090d14] p-3 font-mono text-[11px] leading-relaxed text-[#c6d4ea]">
                      {active.sampleEvent.stack}
                    </pre>
                  </div>
                ) : null}

                {active.sampleEvent ? (
                  <div className="td-card p-5">
                    <h3 className="mb-2 text-xs font-medium tracking-wide text-[#8b9bb4] uppercase">
                      Redacted Sample Payload
                    </h3>
                    <pre className="max-h-64 overflow-auto rounded-lg bg-[#090d14] p-3 font-mono text-[11px] leading-relaxed text-[#9cb0cc]">
                      {JSON.stringify(active.sampleEvent, null, 2)}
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
