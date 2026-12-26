"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { classifyLatency } from "@/lib/insights";
import { formatMs, formatPercent, formatRelative } from "@/lib/params";
import type { RecentTraceSummary, RouteMetric } from "@/lib/storage/types";

type RouteSort = "p95" | "errors" | "volume";
type RouteFilter = "all" | "slow" | "errors";
type TraceFilter = "all" | "errors" | "slow";

function verdictPill(tone: "good" | "info" | "warn" | "danger"): string {
  if (tone === "good") return "td-pill td-pill-good";
  if (tone === "info") return "td-pill td-pill-periwinkle";
  if (tone === "warn") return "td-pill td-pill-warn";
  return "td-pill td-pill-blush";
}

export function ApiPerformanceClient({
  routes,
  traces,
  queryString
}: {
  routes: RouteMetric[];
  traces: RecentTraceSummary[];
  queryString: string;
}) {
  const [search, setSearch] = useState("");
  const [routeFilter, setRouteFilter] = useState<RouteFilter>("all");
  const [routeSort, setRouteSort] = useState<RouteSort>("p95");
  const [traceFilter, setTraceFilter] = useState<TraceFilter>("all");

  const maxP99 = useMemo(
    () => Math.max(100, ...routes.map((r) => Math.max(r.p99Ms, r.p95Ms))),
    [routes]
  );

  const filteredRoutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...routes]
      .filter((r) => {
        if (routeFilter === "slow" && r.p95Ms < 500) return false;
        if (routeFilter === "errors" && r.errorCount === 0) return false;
        if (
          q &&
          !`${r.method} ${r.route} ${r.topSlowSpan?.name ?? ""}`.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (routeSort === "errors") return b.errorRate - a.errorRate || b.error5xx - a.error5xx;
        if (routeSort === "volume") return b.count - a.count;
        return b.p95Ms - a.p95Ms;
      });
  }, [routes, search, routeFilter, routeSort]);

  const maxTraceMs = useMemo(
    () => Math.max(50, ...traces.map((t) => t.durationMs)),
    [traces]
  );

  const filteredTraces = useMemo(() => {
    const list =
      traceFilter === "errors" ? traces.filter((t) => t.status === "error") : [...traces];
    if (traceFilter === "slow") {
      list.sort((a, b) => b.durationMs - a.durationMs);
    }
    return list;
  }, [traces, traceFilter]);

  const qs = queryString ? `?${queryString}` : "";

  return (
    <div className="space-y-6">
      {/* Route Breakdown Card (soft rounded row cards instead of harsh grid) */}
      <section className="td-card p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-bold tracking-tight text-[#141210]">
              Endpoints <span className="font-medium text-[#8a867e]">({filteredRoutes.length})</span>
            </h2>
            <p className="mt-0.5 text-[12px] text-[#6d6960]">
              Bar tracks median (p50) to slow 5% (p95) and worst 1% (p99).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Pill Search */}
            <div className="flex items-center gap-2 rounded-full bg-[#f2f1eb] px-3.5 py-2">
              <Search className="h-3.5 w-3.5 text-[#8a867e]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search route or span…"
                className="w-40 bg-transparent text-[12px] text-[#141210] placeholder-[#8a867e] outline-none"
              />
            </div>

            {/* Pill Toggle (Image 1 Premium/Basic) */}
            <div className="inline-flex rounded-full bg-[#f2f1eb] p-1">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "slow", label: "Slow" },
                  { id: "errors", label: "Errors" }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRouteFilter(opt.id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                    routeFilter === opt.id
                      ? "bg-[#141210] text-[#faf9f5]"
                      : "text-[#5c5952] hover:text-[#141210]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Sort Pill */}
            <select
              value={routeSort}
              onChange={(e) => setRouteSort(e.target.value as RouteSort)}
              aria-label="Sort routes"
              className="rounded-full bg-[#f2f1eb] px-3.5 py-2 text-[11px] font-semibold text-[#141210] outline-none cursor-pointer"
            >
              <option value="p95">Sort: p95</option>
              <option value="errors">Sort: Errors</option>
              <option value="volume">Sort: Volume</option>
            </select>
          </div>
        </div>

        {filteredRoutes.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8a867e]">
            No routes match your current filter.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredRoutes.map((r) => {
              const verdict = classifyLatency(r.p95Ms);
              const p50Left = Math.min(96, (r.p50Ms / maxP99) * 100);
              const p95Width = Math.max(2, Math.min(100, (r.p95Ms / maxP99) * 100));
              const p99Width = Math.max(p95Width, Math.min(100, (r.p99Ms / maxP99) * 100));

              return (
                <div key={`${r.method}:${r.route}`} className="td-row p-4">
                  <div className="grid items-center gap-4 lg:grid-cols-12">
                    {/* Route identity */}
                    <div className="min-w-0 lg:col-span-5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[#141210] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#faf9f5]">
                          {r.method}
                        </span>
                        <span className="truncate font-mono text-[13px] font-semibold text-[#141210]">
                          {r.route}
                        </span>
                        <span className={verdictPill(verdict.tone)}>{verdict.label}</span>
                      </div>
                      <div className="mt-1.5 text-[12px] text-[#6d6960]">
                        {r.topSlowSpan ? (
                          <>
                            Main driver:{" "}
                            <span className="font-mono font-medium text-[#141210]">
                              {r.topSlowSpan.name}
                            </span>{" "}
                            ({r.topSlowSpan.sharePercent}% · {formatMs(r.topSlowSpan.avgDurationMs)} avg)
                          </>
                        ) : (
                          <span>No child spans recorded yet</span>
                        )}
                      </div>
                    </div>

                    {/* Visual latency pill bar */}
                    <div className="lg:col-span-4">
                      <div className="relative h-2.5 w-full rounded-full bg-[#dfddd3]">
                        <div
                          className="absolute inset-y-0 left-0 rounded-full bg-[#f0b0a1]"
                          style={{ width: `${p99Width}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 rounded-full bg-[#141210]"
                          style={{ width: `${p95Width}%` }}
                        />
                        <div
                          className="absolute -top-0.5 -bottom-0.5 w-1 rounded-full bg-[#1c7c5e]"
                          style={{ left: `${p50Left}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[#6d6960]">
                        <span className="text-[#1c7c5e]">p50 {formatMs(r.p50Ms)}</span>
                        <span className="font-semibold text-[#141210]">p95 {formatMs(r.p95Ms)}</span>
                        <span className="text-[#8f2d1f]">p99 {formatMs(r.p99Ms)}</span>
                      </div>
                    </div>

                    {/* Volume & error ratio */}
                    <div className="flex items-center justify-between gap-4 lg:col-span-3 lg:justify-end">
                      <div className="text-right tabular-nums">
                        <div className="text-[14px] font-bold text-[#141210]">
                          {r.count.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-[#8a867e]">requests</div>
                      </div>
                      <span
                        className={`td-pill ${
                          r.error5xx > 0
                            ? "td-pill-blush"
                            : r.errorCount > 0
                              ? "td-pill-warn"
                              : "td-pill-good"
                        }`}
                      >
                        {formatPercent(r.errorRate)} err
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Traces — Image 1 Transactions List Rhythm */}
      <section className="td-card p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-bold tracking-tight text-[#141210]">
              Recent traces{" "}
              <span className="font-medium text-[#8a867e]">({filteredTraces.length})</span>
            </h2>
            <p className="mt-0.5 text-[12px] text-[#6d6960]">
              Tap any request to open its full HTTP → DB → external waterfall.
            </p>
          </div>

          <div className="inline-flex rounded-full bg-[#f2f1eb] p-1">
            {(
              [
                { id: "all", label: "Recent" },
                { id: "errors", label: "Errors" },
                { id: "slow", label: "Slowest" }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTraceFilter(opt.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                  traceFilter === opt.id
                    ? "bg-[#141210] text-[#faf9f5]"
                    : "text-[#5c5952] hover:text-[#141210]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredTraces.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8a867e]">
            No traces match this filter.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredTraces.map((t) => {
              const pct = Math.max(4, Math.min(100, (t.durationMs / maxTraceMs) * 100));
              const isErr = t.status === "error";

              return (
                <Link
                  key={t.traceId}
                  href={`/traces/${t.traceId}${qs}`}
                  className="td-row flex flex-wrap items-center justify-between gap-4 p-3.5"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl font-mono text-[11px] font-bold ${
                        isErr
                          ? "bg-[#f8dfd9] text-[#8f2d1f]"
                          : "bg-[#dcdef5] text-[#2f357a]"
                      }`}
                    >
                      {t.httpStatus ?? (isErr ? "ERR" : "OK")}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[13px] font-semibold text-[#141210]">
                        {t.method ?? "—"} {t.route ?? "—"}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#6d6960]">
                        <span>{t.traceId.slice(0, 10)}…</span>
                        <span>·</span>
                        <span>{t.spanCount} spans</span>
                        <span>·</span>
                        <span>{formatRelative(t.startedAtMs)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="hidden h-2 w-28 overflow-hidden rounded-full bg-[#dfddd3] sm:block">
                      <div
                        className={`h-full rounded-full ${isErr ? "bg-[#b42318]" : "bg-[#141210]"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="min-w-[60px] text-right font-mono text-[13px] font-bold text-[#141210] tabular-nums">
                      {formatMs(t.durationMs)}
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-[#8a867e]" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
