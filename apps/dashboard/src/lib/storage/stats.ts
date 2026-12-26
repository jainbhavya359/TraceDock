/**
 * @tracedock-dev/dashboard — Accurate percentile & retention cohort math.
 *
 * Why keep stats pure & separate from SQL:
 * 1. SQLite lacks native `PERCENTILE_CONT` (and averaging per-minute averages
 *    produces mathematically wrong `p95`/`p99` values).
 * 2. Pure functions make edge cases (empty arrays, single-sample cohorts,
 *    future-day offsets) trivial to unit-test independently of storage.
 */
import type { ImpactCorrelationBucket, RetentionCohort, RetentionDayPoint } from "./types";

export const MS_PER_DAY = 86_400_000;
export const DEFAULT_RETENTION_OFFSETS = [0, 1, 3, 7, 14, 30];

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes an exact percentile using linear interpolation (Hyndman-Fan Type 7,
 * identical to PostgreSQL `PERCENTILE_CONT` and NumPy's default).
 * Never mutates the input array.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const clampedP = Math.max(0, Math.min(100, p));
  const sorted = [...values].sort((a, b) => a - b);

  if (sorted.length === 1) return round2(sorted[0] ?? 0);

  const index = (clampedP / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  const lowerVal = sorted[lower] ?? 0;
  const upperVal = sorted[upper] ?? lowerVal;
  return round2(lowerVal + weight * (upperVal - lowerVal));
}

export function utcDayIndex(tsMs: number): number {
  return Math.floor(tsMs / MS_PER_DAY);
}

export function utcDayKeyFromIndex(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

export function utcDayKey(tsMs: number): string {
  return utcDayKeyFromIndex(utcDayIndex(tsMs));
}

export interface VisitorActivityInput {
  /** Earliest observed UTC day index for each visitor across ALL stored history. */
  firstDayByVisitor: Map<string, number>;
  /** All observed UTC day indices for each visitor. */
  activeDaysByVisitor: Map<string, Set<number>>;
  /** Start of cohort window (inclusive UTC day index). */
  fromDay: number;
  /** End of cohort window (inclusive UTC day index; also acts as "today" so future offsets are omitted). */
  referenceDay: number;
  /** Retention day offsets to evaluate. */
  offsets?: number[];
}

/**
 * Computes Day-N cohort retention matrices.
 *
 * Explicit definition:
 * - A visitor joins cohort Day D iff D is their *first ever* observed day
 *   and `fromDay <= D <= referenceDay`.
 * - Day N return rate = (visitors in cohort D also active on day D + N) / cohortSize.
 * - Any offset where `D + N > referenceDay` is omitted so incomplete future
 *   windows are never misreported as `0%` retention.
 */
export function computeRetentionCohorts(input: VisitorActivityInput): RetentionCohort[] {
  const offsets = input.offsets ?? DEFAULT_RETENTION_OFFSETS;
  const cohorts = new Map<number, string[]>();

  for (const [visitorId, firstDay] of input.firstDayByVisitor.entries()) {
    if (firstDay < input.fromDay || firstDay > input.referenceDay) continue;
    const list = cohorts.get(firstDay);
    if (list) {
      list.push(visitorId);
    } else {
      cohorts.set(firstDay, [visitorId]);
    }
  }

  const sortedDays = [...cohorts.keys()].sort((a, b) => a - b);
  const result: RetentionCohort[] = [];

  for (const day of sortedDays) {
    const members = cohorts.get(day) ?? [];
    const cohortSize = members.length;
    const dayReturns: Record<number, RetentionDayPoint> = {};

    for (const offset of offsets) {
      if (day + offset > input.referenceDay) continue;
      let returned = 0;
      for (const visitorId of members) {
        if (input.activeDaysByVisitor.get(visitorId)?.has(day + offset)) {
          returned += 1;
        }
      }
      dayReturns[offset] = {
        returned,
        rate: cohortSize > 0 ? round2((returned / cohortSize) * 100) : 0
      };
    }

    result.push({
      cohortDate: utcDayKeyFromIndex(day),
      cohortSize,
      dayReturns
    });
  }

  return result;
}

/**
 * Summarizes weighted cohort retention rate for a specific offset across all
 * cohorts mature enough to have reached that day.
 */
export function aggregateCohortOffset(
  cohorts: readonly RetentionCohort[],
  offset: number
): { rate: number | null; cohortSize: number } {
  let totalMembers = 0;
  let totalReturned = 0;

  for (const cohort of cohorts) {
    const point = cohort.dayReturns[offset];
    if (!point) continue;
    totalMembers += cohort.cohortSize;
    totalReturned += point.returned;
  }

  if (totalMembers === 0) {
    return { rate: null, cohortSize: 0 };
  }
  return {
    rate: round2((totalReturned / totalMembers) * 100),
    cohortSize: totalMembers
  };
}

export interface VisitorDayObservation {
  visitorId: string;
  dayIndex: number;
  maxLatencyMs: number | null;
  errorCount: number;
}

const LATENCY_BUCKETS = [
  { label: "< 200ms", match: (ms: number) => ms < 200 },
  { label: "200–500ms", match: (ms: number) => ms >= 200 && ms < 500 },
  { label: "500–1000ms", match: (ms: number) => ms >= 500 && ms < 1000 },
  { label: "1000ms+", match: (ms: number) => ms >= 1000 }
] as const;

/**
 * Correlates backend latency and error exposure with repeat-visit return rates.
 *
 * Only includes visitor-days strictly earlier than `referenceDay` so users
 * arriving on the final day (who haven't had a chance to return yet) don't
 * artificially pull every bucket toward 0%.
 */
export function computeImpactCorrelation(
  observations: readonly VisitorDayObservation[],
  activeDaysByVisitor: Map<string, Set<number>>,
  referenceDay: number
): ImpactCorrelationBucket[] {
  const latencyAgg = new Map<string, { visitors: number; returned: number }>(
    LATENCY_BUCKETS.map((b) => [b.label, { visitors: 0, returned: 0 }])
  );
  const errorAgg = new Map<string, { visitors: number; returned: number }>([
    ["0 errors", { visitors: 0, returned: 0 }],
    ["1+ errors", { visitors: 0, returned: 0 }]
  ]);

  const didReturnLater = (visitorId: string, day: number): boolean => {
    const days = activeDaysByVisitor.get(visitorId);
    if (!days) return false;
    for (const d of days) {
      if (d > day) return true;
    }
    return false;
  };

  for (const obs of observations) {
    if (obs.dayIndex >= referenceDay) continue;
    const returned = didReturnLater(obs.visitorId, obs.dayIndex);

    if (obs.maxLatencyMs !== null) {
      const bucket = LATENCY_BUCKETS.find((b) => b.match(obs.maxLatencyMs!));
      if (bucket) {
        const entry = latencyAgg.get(bucket.label)!;
        entry.visitors += 1;
        if (returned) entry.returned += 1;
      }
    }

    const errLabel = obs.errorCount > 0 ? "1+ errors" : "0 errors";
    const errEntry = errorAgg.get(errLabel)!;
    errEntry.visitors += 1;
    if (returned) errEntry.returned += 1;
  }

  const out: ImpactCorrelationBucket[] = [];
  for (const b of LATENCY_BUCKETS) {
    const entry = latencyAgg.get(b.label)!;
    out.push({
      category: "latency",
      bucket: b.label,
      visitors: entry.visitors,
      returnedVisitors: entry.returned,
      returnRate: entry.visitors > 0 ? round2((entry.returned / entry.visitors) * 100) : 0
    });
  }
  for (const [label, entry] of errorAgg.entries()) {
    out.push({
      category: "errors",
      bucket: label,
      visitors: entry.visitors,
      returnedVisitors: entry.returned,
      returnRate: entry.visitors > 0 ? round2((entry.returned / entry.visitors) * 100) : 0
    });
  }

  return out;
}
