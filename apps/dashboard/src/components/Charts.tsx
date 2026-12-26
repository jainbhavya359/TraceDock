"use client";

import {
  Area,
  AreaChart,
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
  backgroundColor: "#141419",
  border: "1px solid #2a2a35",
  borderRadius: "10px",
  fontSize: "11px",
  fontFamily: "var(--font-ibm-plex-mono), monospace",
  color: "#f4f4f6",
  padding: "8px 12px",
  boxShadow: "0 12px 28px rgba(0,0,0,0.55)"
};

const TICK_STYLE = {
  fill: "#71717a",
  fontSize: 10,
  fontFamily: "var(--font-ibm-plex-mono), monospace"
};

// Harmonious, restrained developer-tool palette
const COLOR_GOOD = "#34d399"; // muted emerald
const COLOR_ACCENT = "#5b9cf6"; // calm steel blue
const COLOR_WARN = "#fbbf24"; // soft amber
const COLOR_BAD = "#f87171"; // soft rose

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

function fillMissingDays(trend: DailyTrendPoint[]): DailyTrendPoint[] {
  if (trend.length <= 1) return trend;
  const sorted = [...trend].sort((a, b) => a.date.localeCompare(b.date));
  const map = new Map<string, number>(sorted.map((p) => [p.date, p.count]));
  const start = new Date(`${sorted[0]!.date}T00:00:00Z`).getTime();
  const end = new Date(`${sorted[sorted.length - 1]!.date}T00:00:00Z`).getTime();
  const dayMs = 86_400_000;
  const spanDays = Math.min(45, Math.max(0, Math.round((end - start) / dayMs)));
  const startClamped = end - spanDays * dayMs;

  const filled: DailyTrendPoint[] = [];
  for (let t = startClamped; t <= end; t += dayMs) {
    const iso = new Date(t).toISOString().slice(0, 10);
    filled.push({ date: iso, count: map.get(iso) ?? 0 });
  }
  return filled;
}

export function LatencyAreaChart({
  points
}: {
  points: Array<{ label: string; ms: number; status: "ok" | "error" }>;
}) {
  if (points.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl bg-[#15151b] text-xs text-[#686873]">
        No API requests recorded in this window yet.
      </div>
    );
  }

  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 14, right: 12, left: -10, bottom: 0 }}>
          <defs>
            <linearGradient id="tdBlueArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={COLOR_ACCENT} stopOpacity={0.26} />
              <stop offset="100%" stopColor={COLOR_ACCENT} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.045)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            tick={TICK_STYLE}
            axisLine={{ stroke: "#222229" }}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={TICK_STYLE}
            axisLine={false}
            tickLine={false}
            tickFormatter={fmtLatencyTick}
            width={48}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "#fafafa" }}
            labelStyle={{ color: "#93c5fd", marginBottom: "3px", fontWeight: 600 }}
            cursor={{ stroke: "rgba(91,156,246,0.35)", strokeWidth: 1, strokeDasharray: "3 3" }}
            formatter={(val) => [fmtLatencyExact(Number(val)), "Latency"]}
          />
          <Area
            type="monotone"
            dataKey="ms"
            stroke={COLOR_ACCENT}
            strokeWidth={2}
            fill="url(#tdBlueArea)"
            activeDot={{ r: 4, fill: "#fafafa", stroke: COLOR_ACCENT, strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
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
      <div className="flex h-64 items-center justify-center rounded-xl bg-[#15151b] text-sm text-[#686873]">
        No API latency spans recorded in this window yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium text-[#a1a1aa]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#34d399]" />
            p50 median
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#5b9cf6]" />
            p95 slow 5%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#f87171]" />
            p99 worst 1%
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <span className="rounded-full border border-[#34d399]/25 bg-[#34d399]/8 px-2.5 py-0.5 text-[#6ee7b7]">
            --- 200ms target
          </span>
          <span className="rounded-full border border-[#f87171]/25 bg-[#f87171]/8 px-2.5 py-0.5 text-[#fca5a5]">
            --- 1s slow
          </span>
        </div>
      </div>

      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 14, right: 12, left: -8, bottom: 8 }}
            barGap={4}
            barCategoryGap="28%"
          >
            <CartesianGrid stroke="rgba(255,255,255,0.045)" strokeDasharray="3 4" vertical={false} />
            <XAxis
              dataKey="label"
              tick={TICK_STYLE}
              axisLine={{ stroke: "#222229" }}
              tickLine={false}
              dy={8}
            />
            <YAxis
              tick={TICK_STYLE}
              axisLine={false}
              tickLine={false}
              tickFormatter={fmtLatencyTick}
              width={52}
            />
            <ReferenceLine y={200} stroke={COLOR_GOOD} strokeDasharray="4 4" strokeOpacity={0.35} />
            <ReferenceLine y={1000} stroke={COLOR_BAD} strokeDasharray="4 4" strokeOpacity={0.4} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: "#e4e4e7", padding: "1px 0" }}
              labelStyle={{ color: "#93c5fd", marginBottom: "4px", fontWeight: 600 }}
              cursor={{ fill: "rgba(255,255,255,0.035)", stroke: "none" }}
              labelFormatter={(_label, payload) => {
                const first = payload?.[0]?.payload as
                  | { fullRoute?: string; count?: number }
                  | undefined;
                if (!first?.fullRoute) return String(_label);
                return `${first.fullRoute} (${first.count ?? 0} req)`;
              }}
              formatter={(val, name) => [fmtLatencyExact(Number(val)), String(name)]}
            />
            <Bar dataKey="p50" name="p50 median" fill={COLOR_GOOD} fillOpacity={0.85} maxBarSize={24} radius={[5, 5, 0, 0]} />
            <Bar dataKey="p95" name="p95 slow 5%" fill={COLOR_ACCENT} fillOpacity={0.9} maxBarSize={24} radius={[5, 5, 0, 0]} />
            <Bar dataKey="p99" name="p99 worst 1%" fill={COLOR_BAD} fillOpacity={0.88} maxBarSize={24} radius={[5, 5, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function ErrorTrendChart({ trend }: { trend: DailyTrendPoint[] }) {
  if (trend.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl bg-[#15151b] text-xs text-[#686873]">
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
        <BarChart data={continuous} margin={{ top: 20, right: 8, left: -18, bottom: 4 }} barCategoryGap="30%">
          <CartesianGrid stroke="rgba(255,255,255,0.045)" strokeDasharray="3 4" vertical={false} />
          <XAxis
            dataKey="shortDate"
            tick={TICK_STYLE}
            axisLine={{ stroke: "#222229" }}
            tickLine={false}
            interval={continuous.length > 14 ? "preserveStartEnd" : 0}
            dy={6}
          />
          <YAxis allowDecimals={false} domain={[0, yMax]} tick={TICK_STYLE} axisLine={false} tickLine={false} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "#fafafa" }}
            labelStyle={{ color: "#fca5a5", marginBottom: "2px" }}
            cursor={{ fill: "rgba(255,255,255,0.035)", stroke: "none" }}
            labelFormatter={(_label, payload) => {
              const first = payload?.[0]?.payload as { date?: string } | undefined;
              return first?.date ?? String(_label);
            }}
            formatter={(val) => [`${val} event${Number(val) === 1 ? "" : "s"}`, "Count"]}
          />
          <Bar
            dataKey="count"
            name="Events"
            fill={COLOR_BAD}
            fillOpacity={0.85}
            maxBarSize={24}
            radius={[5, 5, 0, 0]}
            background={{ fill: "rgba(255,255,255,0.025)", radius: 5 }}
          >
            <LabelList
              dataKey="count"
              position="top"
              formatter={(v) => (Number(v) > 0 ? String(v) : "")}
              style={{
                fill: "#a1a1aa",
                fontSize: 10,
                fontWeight: 500,
                fontFamily: "var(--font-ibm-plex-mono), monospace"
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const LATENCY_BAR_COLORS = [COLOR_GOOD, COLOR_ACCENT, COLOR_WARN, COLOR_BAD];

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
        className={`flex ${compact ? "h-44" : "h-56"} flex-col items-center justify-center rounded-xl bg-[#15151b] px-4 text-center`}
      >
        <p className="text-sm font-medium text-[#a1a1aa]">Not enough multi-day history yet</p>
        <p className="mt-1 max-w-xs text-xs text-[#686873]">
          Needs visitor activity spanning more than one day inside this window.
        </p>
      </div>
    );
  }

  const maxRate = Math.max(0, ...filtered.map((b) => b.returnRate));
  const yCeiling = Math.min(100, Math.max(60, Math.ceil((maxRate + 15) / 20) * 20));

  const chartData = filtered.map((b, idx) => ({
    ...b,
    hasData: b.visitors > 0,
    displayColor:
      category === "errors"
        ? b.bucket === "0 errors"
          ? COLOR_GOOD
          : COLOR_BAD
        : LATENCY_BAR_COLORS[idx] ?? COLOR_ACCENT
  }));

  return (
    <div className="space-y-3">
      <div className={`${compact ? "h-48" : "h-56"} w-full`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 24, right: 12, left: -12, bottom: 4 }} barCategoryGap="30%">
            <CartesianGrid stroke="rgba(255,255,255,0.045)" strokeDasharray="3 4" vertical={false} />
            <XAxis dataKey="bucket" tick={TICK_STYLE} axisLine={{ stroke: "#222229" }} tickLine={false} dy={6} />
            <YAxis domain={[0, yCeiling]} unit="%" tick={TICK_STYLE} axisLine={false} tickLine={false} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: "#fafafa" }}
              labelStyle={{ color: "#93c5fd", marginBottom: "2px" }}
              cursor={{ fill: "rgba(255,255,255,0.035)", stroke: "none" }}
              formatter={(val, _name, item) => {
                const payload = item?.payload as ImpactCorrelationBucket | undefined;
                if (!payload || payload.visitors === 0) return ["No visits", "Sample"];
                return [
                  `${Number(val).toFixed(1)}% (${payload.returnedVisitors}/${payload.visitors} returned)`,
                  "Return rate"
                ];
              }}
            />
            <Bar
              dataKey="returnRate"
              maxBarSize={48}
              radius={[6, 6, 0, 0]}
              background={{ fill: "rgba(255,255,255,0.025)", radius: 6 }}
            >
              {chartData.map((entry) => (
                <Cell
                  key={entry.bucket}
                  fill={entry.hasData ? entry.displayColor : "transparent"}
                  fillOpacity={0.86}
                />
              ))}
              <LabelList
                dataKey="returnRate"
                position="top"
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
                        y={Math.max(16, y - 8)}
                        textAnchor="middle"
                        fill="#52525b"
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
                      fill="#e4e4e7"
                      fontSize={11}
                      fontWeight={600}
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

      <div className="flex flex-wrap items-center justify-center gap-2">
        {chartData.map((entry) => (
          <span
            key={entry.bucket}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#222229] bg-[#15151b] px-2.5 py-0.5 font-mono text-[10px] text-[#a1a1aa]"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: entry.hasData ? entry.displayColor : "#3a3a44" }}
            />
            <span className="text-[#e4e4e7]">{entry.bucket}:</span>
            <span>{entry.hasData ? `n=${entry.visitors}` : "n=0"}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
