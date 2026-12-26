/**
 * @tracedock-dev/dashboard — Shared URL search-param parsing & formatting helpers.
 */
import { MS_PER_DAY } from "./storage/stats";

export type RangeKey = "24h" | "7d" | "14d" | "30d";

export const RANGE_OPTIONS: Array<{ key: RangeKey; label: string; days: number }> = [
  { key: "24h", label: "24h", days: 1 },
  { key: "7d", label: "7d", days: 7 },
  { key: "14d", label: "14d", days: 14 },
  { key: "30d", label: "30d", days: 30 }
];

export interface ParsedDashboardFilter {
  rangeKey: RangeKey;
  fromMs: number;
  toMs: number;
  service: string | undefined;
  queryString: string;
}

export function parseDashboardFilter(
  searchParams: Record<string, string | string[] | undefined>,
  nowMs = Date.now()
): ParsedDashboardFilter {
  const rawRange = Array.isArray(searchParams.range)
    ? searchParams.range[0]
    : searchParams.range;
  const option = RANGE_OPTIONS.find((o) => o.key === rawRange) ?? RANGE_OPTIONS[1]!;

  const rawService = Array.isArray(searchParams.service)
    ? searchParams.service[0]
    : searchParams.service;
  const service = rawService?.trim() || undefined;

  const qs = new URLSearchParams();
  qs.set("range", option.key);
  if (service) qs.set("service", service);

  return {
    rangeKey: option.key,
    fromMs: nowMs - option.days * MS_PER_DAY,
    toMs: nowMs,
    service,
    queryString: qs.toString()
  };
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatPercent(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val.toFixed(1)}%`;
}

export function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatRelative(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}
