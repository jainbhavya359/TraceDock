import type { RetentionCohort } from "@/lib/storage/types";

const OFFSETS = [0, 1, 3, 7, 14, 30];

function cellStyle(rate: number): string {
  if (rate >= 70) return "bg-[#141210] text-[#f5ec2b] font-bold";
  if (rate >= 45) return "bg-[#1c7c5e] text-white font-semibold";
  if (rate >= 25) return "bg-[#dcdef5] text-[#2d326d] font-medium";
  if (rate >= 10) return "bg-[#f8ebd3] text-[#7c4905] font-medium";
  return "bg-[#f2f1eb] text-[#8a867e]";
}

export function CohortMatrix({ cohorts }: { cohorts: RetentionCohort[] }) {
  if (cohorts.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-[#8a867e]">
        No visitor cohorts recorded in this time window yet.
      </div>
    );
  }

  const rows = [...cohorts].reverse().slice(0, 14);

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1.5 text-xs">
          <thead>
            <tr className="font-mono text-[10px] font-medium tracking-wider text-[#8a867e] uppercase">
              <th className="px-2 py-1.5 text-left">First-Seen (UTC)</th>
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
                <td className="px-2 py-1.5 font-mono font-medium text-[#141210]">
                  {cohort.cohortDate}
                </td>
                <td className="px-2 py-1.5 text-right font-mono text-[#6d6960] tabular-nums">
                  n={cohort.cohortSize}
                </td>
                {OFFSETS.map((offset) => {
                  const point = cohort.dayReturns[offset];
                  if (!point) {
                    return (
                      <td
                        key={offset}
                        className="rounded-xl bg-[#f4f3ee] px-2.5 py-2 text-center font-mono text-[#b8b4ab]"
                        title="Window not yet matured"
                      >
                        —
                      </td>
                    );
                  }
                  return (
                    <td
                      key={offset}
                      className={`rounded-xl px-2.5 py-2 text-center font-mono tabular-nums ${cellStyle(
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

      {/* Rounded color legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[#6d6960]">
        <span className="font-medium">Return intensity</span>
        <div className="flex flex-wrap items-center gap-2">
          {[
            { cls: "bg-[#f2f1eb]", label: "<10%" },
            { cls: "bg-[#f8ebd3]", label: "10–24%" },
            { cls: "bg-[#dcdef5]", label: "25–44%" },
            { cls: "bg-[#1c7c5e]", label: "45–69%" },
            { cls: "bg-[#141210]", label: "70%+" }
          ].map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5 rounded-full bg-[#f2f1eb] px-2 py-0.5 font-mono text-[10px]">
              <span className={`h-2.5 w-2.5 rounded-full ${item.cls}`} />
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
