import type { RetentionCohort } from "@/lib/storage/types";

const OFFSETS = [0, 1, 3, 7, 14, 30];

function cellStyle(rate: number): string {
  if (rate >= 70) return "bg-[#5b9cf6] text-[#081326] font-semibold";
  if (rate >= 45) return "bg-[#3168b8] text-white font-medium";
  if (rate >= 25) return "bg-[#1e3a63] text-[#bfdbfe]";
  if (rate >= 10) return "bg-[#162235] text-[#93c5fd]";
  return "td-hatch text-[#686873]";
}

export function CohortMatrix({ cohorts }: { cohorts: RetentionCohort[] }) {
  if (cohorts.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-[#686873]">
        No visitor cohorts recorded in this time window yet.
      </div>
    );
  }

  const rows = [...cohorts].reverse().slice(0, 12);

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1.5 text-xs">
          <thead>
            <tr className="font-mono text-[10px] font-medium tracking-wider text-[#71717a] uppercase">
              <th className="px-2 py-1.5 text-left">Cohort (UTC)</th>
              <th className="px-2 py-1.5 text-right">Size</th>
              {OFFSETS.map((d) => (
                <th key={d} className="px-2 py-1.5 text-center">
                  {d === 0 ? "Day 0" : `D+${d}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cohort) => (
              <tr key={cohort.cohortDate}>
                <td className="px-2 py-1.5 font-mono text-[#d4d4d8]">{cohort.cohortDate}</td>
                <td className="px-2 py-1.5 text-right font-mono text-[#71717a] tabular-nums">
                  n={cohort.cohortSize}
                </td>
                {OFFSETS.map((offset) => {
                  const point = cohort.dayReturns[offset];
                  if (!point) {
                    return (
                      <td
                        key={offset}
                        className="td-hatch rounded-[6px] px-2 py-2 text-center font-mono text-[#52525b]"
                        title="Window not yet matured"
                      >
                        —
                      </td>
                    );
                  }
                  return (
                    <td
                      key={offset}
                      className={`rounded-[6px] px-2 py-2 text-center font-mono tabular-nums ${cellStyle(
                        point.rate
                      )}`}
                      title={`${point.returned} of ${cohort.cohortSize} returned on Day +${offset} (${point.rate.toFixed(1)}%)`}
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

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-[10px] text-[#71717a]">
        <span>Return rate intensity</span>
        <div className="flex flex-wrap items-center gap-2">
          {[
            { cls: "td-hatch", label: "<10%" },
            { cls: "bg-[#162235]", label: "10–24%" },
            { cls: "bg-[#1e3a63]", label: "25–44%" },
            { cls: "bg-[#3168b8]", label: "45–69%" },
            { cls: "bg-[#5b9cf6]", label: "70%+" }
          ].map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span className={`h-2.5 w-3.5 rounded-[3px] ${item.cls}`} />
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
