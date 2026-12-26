import { notFound } from "next/navigation";
import { ErrorExplorerClient } from "@/components/ErrorExplorerClient";
import { parseDashboardFilter } from "@/lib/params";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";
import type { ErrorGroupDetail } from "@/lib/storage/types";

export const dynamic = "force-dynamic";

export default async function ProjectErrorsPage({
  params,
  searchParams
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { projectId } = await params;
  const filter = parseDashboardFilter(await searchParams);
  const { store } = getRuntime();

  const project = await store.findProjectByIdForOwner(projectId, user.id);
  if (!project) notFound();

  const range = { fromMs: filter.fromMs, toMs: filter.toMs, projectId: project.id };
  const groups = await store.getErrorGroups({ ...range, limit: 50 });
  const detailsByFp: Record<string, ErrorGroupDetail> = {};
  const details = await Promise.all(
    groups.map((g) => store.getErrorGroupDetail(g.fingerprint, range))
  );
  groups.forEach((g, idx) => {
    const detail = details[idx];
    if (detail) detailsByFp[g.fingerprint] = detail;
  });

  return (
    <div className="space-y-4">
      <div className="pb-1">
        <h1 className="text-[24px] font-semibold tracking-tight text-white">
          Errors <span className="font-normal text-[#656572]">({groups.length})</span>
        </h1>
        <p className="text-[13px] text-[#858594]">
          Grouped error clusters in {project.name} · Last {filter.rangeKey}
        </p>
      </div>

      <ErrorExplorerClient
        groups={groups}
        detailsByFp={detailsByFp}
        queryString={filter.rangeKey !== "7d" ? `range=${filter.rangeKey}` : ""}
        tracesBasePath={`/projects/${project.id}/traces`}
      />
    </div>
  );
}
