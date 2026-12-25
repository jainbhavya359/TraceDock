import type { RetentionCohort } from "@/lib/storage/types";

const OFFSETS = [0, 1, 3, 7, 14, 30];

function cellBackground(rate: number): string {
  if (rate >= 70) return "bg-emerald-500/35 text-emerald-100";
  if (rate >= 45) return "bg-emerald-500/22 text-emerald-200";
  if (rate >= 25) return "bg-sky-500/22 text-sky-200";
  if (rate >= 10) return "bg-amber-500/20 text-amber-200";
  return "bg-[#141e2e] text-[#8b9bb4]";
}

export function CohortMatrix({ cohorts }: { cohorts: RetentionCohort[] }) {
  if (cohorts.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-[#7387a4]">
        No visitor cohorts recorded in this time window yet.
      </div>
    );
  }

  // Show most recent 14 cohorts so the table stays scannable.
  const rows = [...cohorts].reverse().slice(0, 14);

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-1 text-xs">
        <thead>
          <tr className="text-[11px] font-medium text-[#8b9bb4] uppercase">
            <th className="px-2 py-2 text-left">Cohort (UTC)</th>
            <th className="px-2 py-2 text-right">Users (n)</th>
            {OFFSETS.map((d) => (
              <th key={d} className="px-2 py-2 text-center">
                Day {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cohort) => (
            <tr key={cohort.cohortDate}>
              <td className="px-2 py-1.5 font-mono text-[#d6e0f0]">{cohort.cohortDate}</td>
              <td className="px-2 py-1.5 text-right font-mono text-[#9cb0cc] tabular-nums">
                {cohort.cohortSize}
              </td>
              {OFFSETS.map((offset) => {
                const point = cohort.dayReturns[offset];
                if (!point) {
                  return (
                    <td
                      key={offset}
                      className="rounded bg-[#0b1019] px-2 py-1.5 text-center text-[#475a75]"
                      title="Window not yet matured"
                    >
                      —
                    </td>
                  );
                }
                return (
                  <td
                    key={offset}
                    className={`rounded px-2 py-1.5 text-center font-mono tabular-nums ${cellBackground(
                      point.rate
                    )}`}
                    title={`${point.returned} of ${cohort.cohortSize} returned on Day ${offset}`}
                  >
                    {point.rate.toFixed(0)}%
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
