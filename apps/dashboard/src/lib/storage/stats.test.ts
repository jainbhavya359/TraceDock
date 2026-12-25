import { describe, expect, it } from "vitest";
import {
  aggregateCohortOffset,
  computeImpactCorrelation,
  computeRetentionCohorts,
  percentile
} from "./stats.js";

describe("stats math helpers", () => {
  it("computes true linear-interpolated percentiles without mutating input", () => {
    const raw = [500, 100, 200, 300, 400];
    expect(percentile(raw, 50)).toBe(300);
    expect(percentile(raw, 95)).toBe(480);
    expect(percentile(raw, 99)).toBe(496);
    expect(raw).toEqual([500, 100, 200, 300, 400]);

    expect(percentile([], 95)).toBe(0);
    expect(percentile([42], 99)).toBe(42);
  });

  it("computes Day-N retention cohorts and omits incomplete future offsets", () => {
    const firstDayByVisitor = new Map<string, number>([
      ["v1", 10], // cohort day 10, returned day 11 & 17
      ["v2", 10], // cohort day 10, returned day 11 only
      ["v3", 12], // cohort day 12, returned nowhere yet
      ["v_old", 5] // returning user from before window -> excluded from day 10 cohort!
    ]);

    const activeDaysByVisitor = new Map<string, Set<number>>([
      ["v1", new Set([10, 11, 17])],
      ["v2", new Set([10, 11])],
      ["v3", new Set([12])],
      ["v_old", new Set([5, 10, 11])]
    ]);

    const cohorts = computeRetentionCohorts({
      firstDayByVisitor,
      activeDaysByVisitor,
      fromDay: 10,
      referenceDay: 17,
      offsets: [0, 1, 7]
    });

    expect(cohorts).toHaveLength(2);
    // Cohort day 10 has matured through day 17
    expect(cohorts[0]?.cohortSize).toBe(2);
    expect(cohorts[0]?.dayReturns[0]).toEqual({ returned: 2, rate: 100 });
    expect(cohorts[0]?.dayReturns[1]).toEqual({ returned: 2, rate: 100 });
    expect(cohorts[0]?.dayReturns[7]).toEqual({ returned: 1, rate: 50 });

    // Cohort day 12 has matured for D0 and D1, NOT D7 (12+7=19 > 17)
    expect(cohorts[1]?.cohortSize).toBe(1);
    expect(cohorts[1]?.dayReturns[1]).toEqual({ returned: 0, rate: 0 });
    expect(cohorts[1]?.dayReturns[7]).toBeUndefined();

    expect(aggregateCohortOffset(cohorts, 1)).toEqual({ rate: 66.67, cohortSize: 3 });
    expect(aggregateCohortOffset(cohorts, 7)).toEqual({ rate: 50, cohortSize: 2 });
  });

  it("correlates latency buckets and error exposure with repeat visits", () => {
    const activeDays = new Map<string, Set<number>>([
      ["fast_user", new Set([1, 2])],
      ["slow_user", new Set([1])],
      ["today_user", new Set([5])] // referenceDay=5 -> excluded from return rate denominator
    ]);

    const buckets = computeImpactCorrelation(
      [
        { visitorId: "fast_user", dayIndex: 1, maxLatencyMs: 120, errorCount: 0 },
        { visitorId: "slow_user", dayIndex: 1, maxLatencyMs: 1400, errorCount: 2 },
        { visitorId: "today_user", dayIndex: 5, maxLatencyMs: 80, errorCount: 0 }
      ],
      activeDays,
      5
    );

    const fast = buckets.find((b) => b.bucket === "< 200ms");
    const slow = buckets.find((b) => b.bucket === "1000ms+");
    const noErr = buckets.find((b) => b.bucket === "0 errors");
    const withErr = buckets.find((b) => b.bucket === "1+ errors");

    expect(fast).toMatchObject({ visitors: 1, returnedVisitors: 1, returnRate: 100 });
    expect(slow).toMatchObject({ visitors: 1, returnedVisitors: 0, returnRate: 0 });
    expect(noErr).toMatchObject({ visitors: 1, returnedVisitors: 1, returnRate: 100 });
    expect(withErr).toMatchObject({ visitors: 1, returnedVisitors: 0, returnRate: 0 });
  });
});
