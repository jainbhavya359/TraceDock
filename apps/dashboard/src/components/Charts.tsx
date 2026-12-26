"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import type {
  DailyTrendPoint,
  ImpactCorrelationBucket,
  RouteMetric
} from "@/lib/storage/types";

const TOOLTIP_STYLE = {
  backgroundColor: "#141210",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "14px",
  fontSize: "12px",
  fontFamily: "var(--font-ibm-plex-mono), monospace",
  color: "#f7f5f0",
  padding: "10px 14px",
  boxShadow: "0 14px 30px rgba(20,18,16,0.24)"
};

const TICK_STYLE = {
  fill: "#5c5952",
  fontSize: 11,
  fontFamily: "var(--font-ibm-plex-mono), monospace"
};

const Y_TICK_STYLE = {
  fill: "#8a867e",
  fontSize: 11,
  fontFamily: "var(--font-ibm-plex-mono), monospace"
};

function fmtLatencyTick(value: number): string {
  if (value === 0) return "0";
  if (value >= 1000) {
    const s = value / 1000;
    return `${Number.isInteger(s) ? s : s.toFixed(1)}s`;
  }
  return `${Math.round(value)}ms`;
}

function fmtLatencyExact(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

function fmtShortDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC"
  });
}

/**
 * Fills missing calendar days between the earliest and latest trend point so
 * gaps with zero errors render honestly as `0` instead of compressing the X-axis.
 */
function fillMissingDays(trend: DailyTrendPoint[]): DailyTrendPoint[] {
  if (trend.length <= 1) return trend;
  const sorted = [...trend].sort((a, b) => a.date.localeCompare(b.date));
  const map = new Map<string, number>(sorted.map((p) => [p.date, p.count]));

  const start = new Date(`${sorted[0]!.date}T00:00:00Z`).getTime();
  const end = new Date(`${sorted[sorted.length - 1]!.date}T00:00:00Z`).getTime();
  const dayMs = 86_400_000;
  // Cap filled span to 45 days to avoid runaway loops on odd timestamps.
  const spanDays = Math.min(45, Math.max(0, Math.round((end - start) / dayMs)));
  const startClamped = end - spanDays * dayMs;

  const filled: DailyTrendPoint[] = [];
  for (let t = startClamped; t <= end; t += dayMs) {
    const iso = new Date(t).toISOString().slice(0, 10);
    filled.push({ date: iso, count: map.get(iso) ?? 0 });
  }
  return filled;
}

export function RouteLatencyChart({ routes }: { routes: RouteMetric[] }) {
  const data = routes.slice(0, 8).map((r) => ({
    label: r.route.length > 20 ? `${r.route.slice(0, 19)}…` : r.route,
    fullRoute: `${r.method} ${r.route}`,
    count: r.count,
    p50: Math.round(r.p50Ms),
    p95: Math.round(r.p95Ms),
    p99: Math.round(r.p99Ms)
  }));

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-2xl bg-[#f2f1eb] text-sm text-[#8a867e]">
        No API latency spans recorded in this window yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Clean non-overlapping legend & threshold guide outside the plot area */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-[#4b4842]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#1c7c5e]" />
            p50 median
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#141210]" />
            p95 slow 5%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#d95f4a]" />
            p99 worst 1%
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#d9efe7] px-2.5 py-0.5 font-semibold text-[#1c7c5e]">
            <span className="h-0 w-3 border-t-2 border-dashed border-[#1c7c5e]" />
            200ms target
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f8dfd9] px-2.5 py-0.5 font-semibold text-[#a63424]">
            <span className="h-0 w-3 border-t-2 border-dashed border-[#a63424]" />
            1s slow
          </span>
        </div>
      </div>

      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 16, right: 12, left: -8, bottom: 8 }}
            barGap={4}
            barCategoryGap="24%"
          >
            <CartesianGrid
              strokeDasharray="3 4"
              stroke="rgba(20,18,16,0.09)"
              vertical={false}
            />
            <XAxis
              dataKey="label"
              tick={TICK_STYLE}
              axisLine={{ stroke: "rgba(20,18,16,0.14)" }}
              tickLine={false}
              dy={8}
            />
            <YAxis
              tick={Y_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              tickFormatter={fmtLatencyTick}
              width={52}
            />
            <ReferenceLine
              y={200}
              stroke="#1c7c5e"
              strokeDasharray="4 4"
              strokeOpacity={0.65}
              strokeWidth={1.25}
            />
            <ReferenceLine
              y={1000}
              stroke="#a63424"
              strokeDasharray="4 4"
              strokeOpacity={0.65}
              strokeWidth={1.25}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: "#f7f5f0", padding: "1px 0" }}
              labelStyle={{ color: "#f5ec2b", marginBottom: "4px", fontWeight: 600 }}
              cursor={{ fill: "rgba(220,222,245,0.38)" }}
              labelFormatter={(_label, payload) => {
                const first = payload?.[0]?.payload as
                  | { fullRoute?: string; count?: number }
                  | undefined;
                if (!first?.fullRoute) return String(_label);
                return `${first.fullRoute} (${first.count ?? 0} req)`;
              }}
              formatter={(val, name) => [fmtLatencyExact(Number(val)), String(name)]}
            />
            <Bar dataKey="p50" name="p50 median" fill="#1c7c5e" maxBarSize={28} radius={[8, 8, 0, 0]} />
            <Bar dataKey="p95" name="p95 slow 5%" fill="#141210" maxBarSize={28} radius={[8, 8, 0, 0]} />
            <Bar dataKey="p99" name="p99 worst 1%" fill="#d95f4a" maxBarSize={28} radius={[8, 8, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function ErrorTrendChart({ trend }: { trend: DailyTrendPoint[] }) {
  if (trend.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-2xl bg-[#f2f1eb] text-xs text-[#8a867e]">
        No daily occurrence trend recorded yet.
      </div>
    );
  }

  const continuous = fillMissingDays(trend).map((p) => ({
    ...p,
    shortDate: fmtShortDate(p.date)
  }));

  const maxCount = Math.max(1, ...continuous.map((p) => p.count));
  const yMax = Math.max(4, Math.ceil(maxCount * 1.25));

  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={continuous}
          margin={{ top: 22, right: 8, left: -18, bottom: 4 }}
          barCategoryGap="28%"
        >
          <CartesianGrid
            strokeDasharray="3 4"
            stroke="rgba(20,18,16,0.08)"
            vertical={false}
          />
          <XAxis
            dataKey="shortDate"
            tick={{ ...TICK_STYLE, fontSize: 10 }}
            axisLine={{ stroke: "rgba(20,18,16,0.14)" }}
            tickLine={false}
            interval={continuous.length > 14 ? "preserveStartEnd" : 0}
            dy={6}
          />
          <YAxis
            allowDecimals={false}
            domain={[0, yMax]}
            tick={Y_TICK_STYLE}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "#f7f5f0" }}
            labelStyle={{ color: "#f5ec2b", marginBottom: "3px", fontWeight: 600 }}
            cursor={{ fill: "rgba(240,176,161,0.22)" }}
            labelFormatter={(_label, payload) => {
              const first = payload?.[0]?.payload as { date?: string } | undefined;
              return first?.date ?? String(_label);
            }}
            formatter={(val) => [`${val} event${Number(val) === 1 ? "" : "s"}`, "Count"]}
          />
          <Bar
            dataKey="count"
            name="Events"
            fill="#d95f4a"
            maxBarSize={32}
            radius={[8, 8, 0, 0]}
            background={{ fill: "rgba(20,18,16,0.035)", radius: 8 }}
          >
            <LabelList
              dataKey="count"
              position="top"
              formatter={(v) => (Number(v) > 0 ? String(v) : "")}
              style={{
                fill: "#4b4842",
                fontSize: 10,
                fontWeight: 600,
                fontFamily: "var(--font-ibm-plex-mono), monospace"
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const LATENCY_BAR_COLORS = ["#1c7c5e", "#5f67d6", "#d9a018", "#d95f4a"];

export function ImpactCorrelationChart({
  buckets,
  category,
  compact = false
}: {
  buckets: ImpactCorrelationBucket[];
  category: "latency" | "errors";
  compact?: boolean;
}) {
  const filtered = buckets.filter((b) => b.category === category);
  const totalVisitors = filtered.reduce((acc, b) => acc + b.visitors, 0);

  if (totalVisitors === 0) {
    return (
      <div
        className={`flex ${compact ? "h-44" : "h-56"} flex-col items-center justify-center rounded-2xl bg-[#f2f1eb] px-4 text-center`}
      >
        <p className="text-sm font-semibold text-[#4b4842]">Not enough multi-day history yet</p>
        <p className="mt-1 max-w-xs text-xs text-[#8a867e]">
          Needs visitor activity spanning more than one day inside this window.
        </p>
      </div>
    );
  }

  const maxRate = Math.max(0, ...filtered.map((b) => b.returnRate));
  const yCeiling = Math.min(100, Math.max(60, Math.ceil((maxRate + 15) / 20) * 20));

  const chartData = filtered.map((b, idx) => ({
    ...b,
    // Keep zero-visitor buckets explicitly distinguishable from 0% return rate.
    hasData: b.visitors > 0,
    displayColor:
      category === "errors"
        ? b.bucket === "0 errors"
          ? "#1c7c5e"
          : "#d95f4a"
        : LATENCY_BAR_COLORS[idx] ?? "#141210"
  }));

  return (
    <div className="space-y-3">
      <div className={`${compact ? "h-48" : "h-56"} w-full`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            margin={{ top: 26, right: 12, left: -12, bottom: 4 }}
            barCategoryGap="26%"
          >
            <CartesianGrid
              strokeDasharray="3 4"
              stroke="rgba(20,18,16,0.08)"
              vertical={false}
            />
            <XAxis
              dataKey="bucket"
              tick={TICK_STYLE}
              axisLine={{ stroke: "rgba(20,18,16,0.14)" }}
              tickLine={false}
              dy={6}
            />
            <YAxis
              domain={[0, yCeiling]}
              unit="%"
              tick={Y_TICK_STYLE}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: "#f7f5f0" }}
              labelStyle={{ color: "#f5ec2b", marginBottom: "3px", fontWeight: 600 }}
              cursor={{ fill: "rgba(220,222,245,0.35)" }}
              formatter={(val, _name, item) => {
                const payload = item?.payload as ImpactCorrelationBucket | undefined;
                if (!payload || payload.visitors === 0) {
                  return ["No visits in this tier", "Sample"];
                }
                return [
                  `${Number(val).toFixed(1)}% (${payload.returnedVisitors}/${payload.visitors} returned)`,
                  "Return rate"
                ];
              }}
            />
            <Bar
              dataKey="returnRate"
              maxBarSize={58}
              radius={[10, 10, 0, 0]}
              background={{ fill: "rgba(20,18,16,0.03)", radius: 10 }}
            >
              {chartData.map((entry) => (
                <Cell
                  key={entry.bucket}
                  fill={entry.hasData ? entry.displayColor : "transparent"}
                />
              ))}
              <LabelList
                dataKey="returnRate"
                position="top"
                formatter={(val) => `${Math.round(Number(val))}%`}
                content={(props) => {
                  const idx = typeof props.index === "number" ? props.index : -1;
                  const entry = chartData[idx];
                  const x = Number(props.x ?? 0);
                  const y = Number(props.y ?? 0);
                  const width = Number(props.width ?? 0);
                  if (!entry) return null;

                  if (!entry.hasData) {
                    return (
                      <text
                        x={x + width / 2}
                        y={Math.max(16, y - 10)}
                        textAnchor="middle"
                        fill="#9b958c"
                        fontSize={10}
                        fontFamily="var(--font-ibm-plex-mono), monospace"
                      >
                        no data
                      </text>
                    );
                  }

                  return (
                    <text
                      x={x + width / 2}
                      y={y - 7}
                      textAnchor="middle"
                      fill="#141210"
                      fontSize={11}
                      fontWeight={700}
                      fontFamily="var(--font-ibm-plex-mono), monospace"
                    >
                      {entry.returnRate.toFixed(0)}%
                    </text>
                  );
                }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Explicit sample-size strip beneath each chart so zero/small buckets are never misleading */}
      <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
        {chartData.map((entry) => (
          <span
            key={entry.bucket}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#f2f1eb] px-2.5 py-1 font-mono text-[10px] text-[#5c5952]"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: entry.hasData ? entry.displayColor : "#c7c3b8"
              }}
            />
            <span className="font-semibold text-[#141210]">{entry.bucket}:</span>
            <span>
              {entry.hasData
                ? `${entry.returnedVisitors}/${entry.visitors} (n=${entry.visitors})`
                : "n=0"}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
