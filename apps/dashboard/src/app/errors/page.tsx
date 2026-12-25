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

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Error Explorer</h1>
        <p className="mt-1 text-sm text-[#8b9bb4]">
          Errors grouped by normalized fingerprint with occurrence trends, affected users, and redacted sample payloads.
        </p>
      </div>

      <ErrorExplorerClient groups={groups} detailsByFp={detailsByFp} />
    </div>
  );
}
