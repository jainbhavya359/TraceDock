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

export function ApiPerformanceClient({
  routes,
  traces,
  queryString,
  tracesBasePath = "/traces"
}: {
  routes: RouteMetric[];
  traces: RecentTraceSummary[];
  queryString: string;
  tracesBasePath?: string;
}) {
  const [search, setSearch] = useState("");
  const [routeFilter, setRouteFilter] = useState<RouteFilter>("all");
  const [routeSort, setRouteSort] = useState<RouteSort>("p95");
  const [traceFilter, setTraceFilter] = useState<TraceFilter>("all");
  const [traceSearch, setTraceSearch] = useState("");
  const [minDurationMs, setMinDurationMs] = useState<number>(0);

  const maxP99 = useMemo(() => Math.max(100, ...routes.map((r) => Math.max(r.p99Ms, r.p95Ms))), [routes]);

  const filteredRoutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...routes]
      .filter((r) => {
        if (routeFilter === "slow" && r.p95Ms < 500) return false;
        if (routeFilter === "errors" && r.errorCount === 0) return false;
        if (q && !`${r.method} ${r.route} ${r.topSlowSpan?.name ?? ""}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (routeSort === "errors") return b.errorRate - a.errorRate || b.error5xx - a.error5xx;
        if (routeSort === "volume") return b.count - a.count;
        return b.p95Ms - a.p95Ms;
      });
  }, [routes, search, routeFilter, routeSort]);

  const maxTraceMs = useMemo(() => Math.max(50, ...traces.map((t) => t.durationMs)), [traces]);

  const filteredTraces = useMemo(() => {
    const q = traceSearch.trim().toLowerCase();
    const list = traces.filter((t) => {
      if (traceFilter === "errors" && t.status !== "error") return false;
      if (minDurationMs > 0 && t.durationMs < minDurationMs) return false;
      if (q) {
        const hay = `${t.traceId} ${t.method ?? ""} ${t.route ?? ""} ${t.httpStatus ?? ""} ${t.service}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (traceFilter === "slow") list.sort((a, b) => b.durationMs - a.durationMs);
    return list;
  }, [traces, traceFilter, traceSearch, minDurationMs]);

  const qs = queryString ? `?${queryString}` : "";

  return (
    <div className="space-y-4">
      <section className="td-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1e1e26] px-5 py-4">
          <h2 className="text-[14px] font-medium text-[#e4e4ea]">
            Endpoints <span className="text-[#656572]">({filteredRoutes.length})</span>
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-full border border-[#262630] bg-[#16161b] px-3 py-1.5">
              <Search className="h-3.5 w-3.5 text-[#656572]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter route…"
                className="w-36 bg-transparent text-[11px] text-white placeholder-[#656572] outline-none"
              />
            </div>

            <div className="inline-flex rounded-full border border-[#23232c] bg-[#16161b] p-0.5">
              {(["all", "slow", "errors"] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setRouteFilter(opt)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                    routeFilter === opt ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]" : "text-[#9c9ca8]"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-full border border-[#23232c] bg-[#16161b] p-0.5">
              {(
                [
                  { id: "p95", label: "p95" },
                  { id: "errors", label: "Err" },
                  { id: "volume", label: "Vol" }
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setRouteSort(s.id)}
                  className={`rounded-full px-2.5 py-1 font-mono text-[10px] cursor-pointer ${
                    routeSort === s.id ? "bg-[#5b9cf6]/18 text-[#5b9cf6]" : "text-[#787886]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1c1c24] bg-[#0e0e12] font-mono text-[10px] text-[#787886] uppercase">
              <tr>
                <th className="px-5 py-2.5">Route</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Requests</th>
                <th className="w-52 px-3 py-2.5">p50 · p95 · p99</th>
                <th className="px-3 py-2.5 text-right">Error %</th>
                <th className="px-5 py-2.5">Top Driver</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#191921]">
              {filteredRoutes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-[#656572]">
                    No routes match the current filter.
                  </td>
                </tr>
              ) : (
                filteredRoutes.map((r) => {
                  const verdict = classifyLatency(r.p95Ms);
                  const p50Left = Math.min(96, (r.p50Ms / maxP99) * 100);
                  const p95Width = Math.max(2, Math.min(100, (r.p95Ms / maxP99) * 100));
                  const p99Width = Math.max(p95Width, Math.min(100, (r.p99Ms / maxP99) * 100));

                  return (
                    <tr key={`${r.method}:${r.route}`} className="transition-colors hover:bg-[#16161b]">
                      <td className="px-5 py-3 font-mono text-[#f4f4f6]">
                        <span className="mr-2 rounded bg-[#1f1f2a] px-1.5 py-0.5 text-[10px] font-semibold text-[#5b9cf6]">
                          {r.method}
                        </span>
                        {r.route}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`td-pill ${
                            verdict.tone === "good"
                              ? "td-pill-lime"
                              : verdict.tone === "info"
                                ? "td-pill-violet"
                                : "td-pill-orange"
                          }`}
                        >
                          {verdict.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#b8b8c4] tabular-nums">
                        {r.count.toLocaleString()}
                      </td>
                      <td className="px-3 py-3">
                        <div className="relative h-1.5 w-full rounded-full bg-[#22222c]">
                          <div className="absolute inset-y-0 left-0 rounded-full bg-[#f87171]/45" style={{ width: `${p99Width}%` }} />
                          <div className="absolute inset-y-0 left-0 rounded-full bg-[#5b9cf6]" style={{ width: `${p95Width}%` }} />
                          <div className="absolute -top-0.5 -bottom-0.5 w-1 rounded-full bg-[#34d399]" style={{ left: `${p50Left}%` }} />
                        </div>
                        <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#787886]">
                          <span className="text-[#34d399]">{formatMs(r.p50Ms)}</span>
                          <span className="text-[#d4d4dc]">{formatMs(r.p95Ms)}</span>
                          <span className="text-[#fca5a5]">{formatMs(r.p99Ms)}</span>
                        </div>
                      </td>
                      <td className={`px-3 py-3 text-right font-mono tabular-nums ${r.errorRate > 0 ? "text-[#fca5a5]" : "text-[#34d399]"}`}>
                        {formatPercent(r.errorRate)}
                      </td>
                      <td className="px-5 py-3 text-[#9c9ca8]">
                        {r.topSlowSpan ? (
                          <span className="font-mono text-[11px]">
                            <span className="text-[#e4e4ea]">{r.topSlowSpan.name}</span>{" "}
                            <span className="text-[#787886]">({r.topSlowSpan.sharePercent}%)</span>
                          </span>
                        ) : (
                          <span className="text-[#52525e]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="td-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1e1e26] px-5 py-4">
          <h2 className="text-[14px] font-medium text-[#e4e4ea]">
            Recent Traces <span className="text-[#656572]">({filteredTraces.length})</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-full border border-[#262630] bg-[#16161b] px-3 py-1.5">
              <Search className="h-3.5 w-3.5 text-[#656572]" />
              <input
                type="text"
                value={traceSearch}
                onChange={(e) => setTraceSearch(e.target.value)}
                placeholder="trace ID, route, status…"
                className="w-40 bg-transparent text-[11px] text-white placeholder-[#656572] outline-none"
              />
            </div>

            <div className="inline-flex rounded-full border border-[#23232c] bg-[#16161b] p-0.5">
              {[
                { label: "Any", ms: 0 },
                { label: ">100ms", ms: 100 },
                { label: ">500ms", ms: 500 },
                { label: ">1s", ms: 1000 }
              ].map((d) => (
                <button
                  key={d.ms}
                  type="button"
                  onClick={() => setMinDurationMs(d.ms)}
                  className={`rounded-full px-2.5 py-1 font-mono text-[10px] cursor-pointer ${
                    minDurationMs === d.ms ? "bg-[#5b9cf6]/20 text-[#93c5fd]" : "text-[#787886]"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-full border border-[#23232c] bg-[#16161b] p-0.5">
              {(["all", "errors", "slow"] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setTraceFilter(opt)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                    traceFilter === opt ? "bg-[#f4f4f6] font-semibold text-[#0d0d10]" : "text-[#9c9ca8]"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#191921]">
          {filteredTraces.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#656572]">No traces match this filter.</div>
          ) : (
            filteredTraces.map((t) => {
              const pct = Math.max(4, Math.min(100, (t.durationMs / maxTraceMs) * 100));
              const isErr = t.status === "error";
              return (
                <Link
                  key={t.traceId}
                  href={`${tracesBasePath}/${t.traceId}${qs}`}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 text-xs transition-colors hover:bg-[#16161b]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`td-pill font-mono ${isErr ? "td-pill-orange" : "td-pill-lime"}`}>
                      {t.httpStatus ?? (isErr ? "ERR" : "OK")}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-mono font-medium text-[#f4f4f6]">
                        {t.method ?? "—"} {t.route ?? "—"}
                      </div>
                      <div className="font-mono text-[10px] text-[#656572]">
                        {t.traceId.slice(0, 12)}… · {t.spanCount} spans · {formatRelative(t.startedAtMs)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-[#22222c] sm:block">
                      <div className={`h-full rounded-full ${isErr ? "bg-[#f87171]" : "bg-[#5b9cf6]"}`} style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-16 text-right font-mono font-medium text-white tabular-nums">
                      {formatMs(t.durationMs)}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-[#656572]" />
                  </div>
                </Link>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
