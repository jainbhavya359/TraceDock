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
  queryString
}: {
  groups: ErrorGroupSummary[];
  detailsByFp: Record<string, ErrorGroupDetail>;
  queryString: string;
}) {
  const [sourceFilter, setSourceFilter] = useState<"all" | "server" | "browser">("all");
  const [search, setSearch] = useState("");
  const [evidenceTab, setEvidenceTab] = useState<"stack" | "payload">("stack");

  const totalEvents = useMemo(
    () => groups.reduce((acc, g) => acc + g.count, 0),
    [groups]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (sourceFilter !== "all" && g.source !== sourceFilter) return false;
      if (
        q &&
        !`${g.errorName} ${g.message} ${g.sampleRoute ?? ""} ${g.fingerprint}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [groups, sourceFilter, search]);

  const [selectedFp, setSelectedFp] = useState<string>(groups[0]?.fingerprint ?? "");
  const active =
    filtered.find((g) => g.fingerprint === selectedFp) ?? filtered[0] ?? null;
  const activeDetail = active ? detailsByFp[active.fingerprint] : undefined;
  const activeShare =
    active && totalEvents > 0 ? Math.round((active.count / totalEvents) * 100) : 0;

  const qs = queryString ? `?${queryString}` : "";

  return (
    <div className="space-y-5">
      {/* Pill Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-full bg-[#faf9f5] p-1 shadow-[0_1px_2px_rgba(20,18,16,0.04)]">
            {(["all", "server", "browser"] as const).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold capitalize transition-all cursor-pointer ${
                  sourceFilter === src
                    ? "bg-[#141210] text-[#faf9f5]"
                    : "text-[#5c5952] hover:text-[#141210]"
                }`}
              >
                {src}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 rounded-full bg-[#faf9f5] px-3.5 py-2 shadow-[0_1px_2px_rgba(20,18,16,0.04)]">
            <Search className="h-3.5 w-3.5 text-[#8a867e]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search errors, routes…"
              className="w-52 bg-transparent text-[12px] text-[#141210] placeholder-[#8a867e] outline-none"
            />
          </div>
        </div>

        <span className="text-[12px] font-medium text-[#6d6960]">
          {filtered.length} of {groups.length} groups
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="td-card p-12 text-center text-sm text-[#8a867e]">
          No errors captured for this filter and time window.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Tactile Triage List (Selected card flips to Obsidian!) */}
          <div className="space-y-2.5 lg:col-span-5">
            {filtered.map((g) => {
              const selected = active?.fingerprint === g.fingerprint;
              const share =
                totalEvents > 0 ? Math.round((g.count / totalEvents) * 100) : 0;

              return (
                <button
                  key={g.fingerprint}
                  type="button"
                  onClick={() => setSelectedFp(g.fingerprint)}
                  className={`block w-full rounded-[24px] p-4 text-left transition-all cursor-pointer ${
                    selected
                      ? "bg-[#141210] text-[#f7f5f0] shadow-[0_16px_30px_-14px_rgba(20,18,16,0.45)]"
                      : "td-card hover:bg-white"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[14px] font-bold ${
                            selected ? "text-[#f7f5f0]" : "text-[#141210]"
                          }`}
                        >
                          {g.errorName}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            selected
                              ? "bg-[#f5ec2b] text-[#141210]"
                              : g.source === "server"
                                ? "bg-[#f8dfd9] text-[#8f2d1f]"
                                : "bg-[#dcdef5] text-[#2f357a]"
                          }`}
                        >
                          {g.source}
                        </span>
                      </div>
                      <p
                        className={`mt-1 line-clamp-2 text-[12px] ${
                          selected ? "text-[#c4beb4]" : "text-[#5c5952]"
                        }`}
                      >
                        {g.message}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div
                        className={`text-[16px] font-bold ${
                          selected ? "text-[#f5ec2b]" : "text-[#b42318]"
                        }`}
                      >
                        {g.count}
                      </div>
                      <div
                        className={`text-[10px] font-medium ${
                          selected ? "text-[#a6a098]" : "text-[#8a867e]"
                        }`}
                      >
                        {share}%
                      </div>
                    </div>
                  </div>

                  <div
                    className={`mt-3 h-1.5 w-full overflow-hidden rounded-full ${
                      selected ? "bg-white/14" : "bg-[#ecebe4]"
                    }`}
                  >
                    <div
                      className={`h-full rounded-full ${
                        selected ? "bg-[#f0b0a1]" : "bg-[#141210]"
                      }`}
                      style={{ width: `${Math.max(4, share)}%` }}
                    />
                  </div>

                  <div
                    className={`mt-2.5 flex items-center gap-2 font-mono text-[10px] ${
                      selected ? "text-[#a6a098]" : "text-[#8a867e]"
                    }`}
                  >
                    <span>{g.affectedUsers} users</span>
                    <span>·</span>
                    <span>{g.affectedSessions} sessions</span>
                    <span className="ml-auto">{formatRelative(g.lastSeenMs)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right: Structured Investigation Dossier */}
          <div className="space-y-5 lg:col-span-7">
            {active ? (
              <>
                <div className="td-card p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`td-pill ${
                            active.source === "server" ? "td-pill-blush" : "td-pill-periwinkle"
                          }`}
                        >
                          {active.source}
                        </span>
                        <span className="td-pill td-pill-muted font-mono text-[10px]">
                          fp:{active.fingerprint.slice(0, 10)}
                        </span>
                      </div>
                      <h2 className="mt-3 text-[24px] leading-tight font-bold tracking-tight text-[#141210]">
                        {active.errorName}
                      </h2>
                      <p className="mt-1 break-words text-[14px] text-[#4b4842]">
                        {active.message}
                      </p>
                    </div>

                    {active.sampleTraceId ? (
                      <Link
                        href={`/traces/${active.sampleTraceId}${qs}`}
                        className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#141210] py-2 pr-2 pl-4 text-[12px] font-semibold text-[#faf9f5] transition-colors hover:bg-[#2a2622]"
                      >
                        <span>View trace</span>
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f5ec2b] text-[#141210]">
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </span>
                      </Link>
                    ) : null}
                  </div>

                  {/* Plain-English Summary Callout */}
                  <div className="mt-4 rounded-2xl bg-[#f8dfd9] p-4 text-[13px] leading-relaxed text-[#5c1e14]">
                    Occurred <strong>{active.count} times</strong> ({activeShare}% of all failures), affecting{" "}
                    <strong>
                      {active.affectedUsers} user{active.affectedUsers === 1 ? "" : "s"}
                    </strong>{" "}
                    across {active.affectedSessions} session{active.affectedSessions === 1 ? "" : "s"}
                    {active.sampleRoute ? (
                      <>
                        {" "}on{" "}
                        <code className="rounded bg-white/60 px-1.5 py-0.5 font-mono text-[12px]">
                          {active.sampleRoute}
                        </code>
                      </>
                    ) : null}
                    . Last seen {formatRelative(active.lastSeenMs)}.
                  </div>

                  <div className="mt-5 grid grid-cols-3 gap-3">
                    <div className="rounded-2xl bg-[#f2f1eb] p-3.5">
                      <div className="text-[11px] font-medium text-[#6d6960]">Events</div>
                      <div className="mt-1 text-[22px] font-bold text-[#141210] tabular-nums">
                        {active.count}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[#f2f1eb] p-3.5">
                      <div className="text-[11px] font-medium text-[#6d6960]">Users hit</div>
                      <div className="mt-1 text-[22px] font-bold text-[#141210] tabular-nums">
                        {active.affectedUsers}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[#f2f1eb] p-3.5">
                      <div className="text-[11px] font-medium text-[#6d6960]">Share</div>
                      <div className="mt-1 text-[22px] font-bold text-[#b42318] tabular-nums">
                        {activeShare}%
                      </div>
                    </div>
                  </div>
                </div>

                {/* Daily Trend */}
                <div className="td-card p-6">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-[16px] font-bold text-[#141210]">Daily frequency</h3>
                    <span className="font-mono text-[11px] text-[#8a867e]">
                      First seen {formatRelative(active.firstSeenMs)}
                    </span>
                  </div>
                  <ErrorTrendChart trend={activeDetail?.trend ?? []} />
                </div>

                {/* Progressive Disclosure Technical Evidence */}
                {active.sampleEvent ? (
                  <div className="td-obsidian-card overflow-hidden p-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-full bg-white/10 p-1">
                        {active.sampleEvent.stack ? (
                          <button
                            type="button"
                            onClick={() => setEvidenceTab("stack")}
                            className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                              evidenceTab === "stack"
                                ? "bg-[#f5ec2b] text-[#141210]"
                                : "text-[#d1ccc0] hover:text-white"
                            }`}
                          >
                            Stack trace
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setEvidenceTab("payload")}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                            evidenceTab === "payload" || !active.sampleEvent.stack
                              ? "bg-[#f5ec2b] text-[#141210]"
                              : "text-[#d1ccc0] hover:text-white"
                          }`}
                        >
                          Redacted JSON
                        </button>
                      </div>
                      <span className="text-[11px] text-[#a6a098]">PII & secrets stripped</span>
                    </div>

                    {evidenceTab === "stack" && active.sampleEvent.stack ? (
                      <pre className="td-code-dark max-h-72 overflow-auto rounded-2xl bg-black/35 p-4 font-mono text-[11px] leading-relaxed text-[#f0ede6]">
                        {active.sampleEvent.stack}
                      </pre>
                    ) : (
                      <pre className="td-code-dark max-h-72 overflow-auto rounded-2xl bg-black/35 p-4 font-mono text-[11px] leading-relaxed text-[#dedad0]">
                        {JSON.stringify(active.sampleEvent, null, 2)}
                      </pre>
                    )}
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
