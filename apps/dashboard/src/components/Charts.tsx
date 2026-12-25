"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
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
  backgroundColor: "#0c121c",
  border: "1px solid #263650",
  borderRadius: "8px",
  fontSize: "12px",
  color: "#e6edf7"
};

export function RouteLatencyChart({ routes }: { routes: RouteMetric[] }) {
  const data = routes.slice(0, 8).map((r) => ({
    label: r.route.length > 22 ? `${r.route.slice(0, 22)}…` : r.route,
    p50: r.p50Ms,
    p95: r.p95Ms,
    p99: r.p99Ms
  }));

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-[#7387a4]">
        No API latency spans recorded in this window yet.
      </div>
    );
  }

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e2a3d" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: "#8b9bb4", fontSize: 11 }}
            axisLine={{ stroke: "#1e2a3d" }}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: "#8b9bb4", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            unit="ms"
          />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(56,189,248,0.06)" }} />
          <Legend wrapperStyle={{ fontSize: "12px", color: "#9cb0cc" }} />
          <Bar dataKey="p50" name="p50" fill="#10b981" radius={[4, 4, 0, 0]} />
          <Bar dataKey="p95" name="p95" fill="#38bdf8" radius={[4, 4, 0, 0]} />
          <Bar dataKey="p99" name="p99" fill="#f59e0b" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ErrorTrendChart({ trend }: { trend: DailyTrendPoint[] }) {
  if (trend.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center text-xs text-[#7387a4]">
        No occurrence trend data.
      </div>
    );
  }

  return (
    <div className="h-44 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={trend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e2a3d" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: "#8b9bb4", fontSize: 10 }}
            axisLine={{ stroke: "#1e2a3d" }}
            tickLine={false}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: "#8b9bb4", fontSize: 10 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(244,63,94,0.08)" }} />
          <Bar dataKey="count" name="Occurrences" fill="#f43f5e" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ImpactCorrelationChart({
  buckets,
  category
}: {
  buckets: ImpactCorrelationBucket[];
  category: "latency" | "errors";
}) {
  const filtered = buckets.filter((b) => b.category === category);
  const totalVisitors = filtered.reduce((acc, b) => acc + b.visitors, 0);

  if (totalVisitors === 0) {
    return (
      <div className="flex h-56 items-center justify-center text-center text-sm text-[#7387a4]">
        Not enough multi-day visitor history yet.
        <br />
        Needs observations older than the final day in this window.
      </div>
    );
  }

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={filtered} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e2a3d" vertical={false} />
          <XAxis
            dataKey="bucket"
            tick={{ fill: "#8b9bb4", fontSize: 11 }}
            axisLine={{ stroke: "#1e2a3d" }}
            tickLine={false}
          />
          <YAxis
            domain={[0, 100]}
            unit="%"
            tick={{ fill: "#8b9bb4", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(val, _name, item) => {
              const payload = item?.payload as ImpactCorrelationBucket | undefined;
              return [
                `${val}% (${payload?.returnedVisitors ?? 0}/${payload?.visitors ?? 0} returned)`,
                "Return Rate"
              ];
            }}
          />
          <Bar dataKey="returnRate" radius={[6, 6, 0, 0]}>
            {filtered.map((entry, idx) => {
              const color =
                category === "errors"
                  ? entry.bucket === "0 errors"
                    ? "#10b981"
                    : "#f43f5e"
                  : ["#10b981", "#38bdf8", "#f59e0b", "#f43f5e"][idx] ?? "#38bdf8";
              return <Cell key={entry.bucket} fill={color} />;
            })}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
