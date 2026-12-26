import { ErrorExplorerClient } from "@/components/ErrorExplorerClient";
import { parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";
import type { ErrorGroupDetail } from "@/lib/storage/types";

export const dynamic = "force-dynamic";

export default async function ErrorsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();
  const range = { fromMs: filter.fromMs, toMs: filter.toMs, service: filter.service };

  const groups = store.getErrorGroups({ ...range, limit: 50 });
  const detailsByFp: Record<string, ErrorGroupDetail> = {};
  for (const g of groups) {
    const detail = store.getErrorGroupDetail(g.fingerprint, range);
    if (detail) detailsByFp[g.fingerprint] = detail;
  }

  const totalEvents = groups.reduce((acc, g) => acc + g.count, 0);
  const serverEvents = groups
    .filter((g) => g.source === "server")
    .reduce((acc, g) => acc + g.count, 0);
  const browserEvents = totalEvents - serverEvents;
  const serverPct = totalEvents > 0 ? Math.round((serverEvents / totalEvents) * 100) : 0;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 pt-1">
        <div>
          <p className="text-[14px] font-medium text-[#6d6960]">
            Deduplicated by fingerprint · Last {filter.rangeKey}
          </p>
          <h1 className="mt-1 text-[34px] leading-[1.08] font-bold tracking-tight text-[#141210] md:text-[40px]">
            Error Explorer{" "}
            <span className="font-medium text-[#8a867e]">({groups.length})</span>
          </h1>
        </div>

        {totalEvents > 0 ? (
          <div className="td-card flex flex-wrap items-center gap-4 px-5 py-3">
            <div className="flex items-center gap-2.5 text-[12px] font-semibold">
              <span className="td-pill td-pill-blush">Server {serverPct}%</span>
              <span className="td-pill td-pill-periwinkle">Browser {100 - serverPct}%</span>
            </div>
            <div className="flex h-2.5 w-32 overflow-hidden rounded-full bg-[#ecebe4]">
              <div className="h-full bg-[#f0b0a1]" style={{ width: `${serverPct}%` }} />
              <div className="h-full bg-[#5f67d6]" style={{ width: `${100 - serverPct}%` }} />
            </div>
            <span className="font-mono text-[12px] font-semibold text-[#6d6960] tabular-nums">
              {totalEvents} total ({serverEvents}s / {browserEvents}b)
            </span>
          </div>
        ) : null}
      </header>

      <ErrorExplorerClient
        groups={groups}
        detailsByFp={detailsByFp}
        queryString={filter.queryString}
      />
    </div>
  );
}
