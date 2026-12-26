import { ProjectsHubClient } from "@/components/ProjectsHubClient";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";
import { MS_PER_DAY } from "@/lib/storage/stats";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const user = await requireUser();
  const { store } = getRuntime();
  const nowMs = Date.now();
  const range = { fromMs: nowMs - 7 * MS_PER_DAY, toMs: nowMs };

  const projects = store.listProjectsByOwner(user.id).map((p) => {
    const connection = store.getProjectConnectionStatus(p.id, nowMs);
    const overview = store.getOverview({ ...range, projectId: p.id });
    const pages = store.getPageMetrics({ ...range, projectId: p.id });
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      keyPrefix: p.keyPrefix,
      connection,
      overview: {
        totalRequests: overview.totalRequests,
        errorRate: overview.errorRate,
        p95LatencyMs: overview.p95LatencyMs,
        errorCount: overview.errorCount,
        pageViews: pages.reduce((acc, pg) => acc + pg.views, 0)
      }
    };
  });

  const legacyEventCount = store.getLegacyEventCount();
  const legacyServices = legacyEventCount > 0 ? store.getServices() : [];

  return (
    <ProjectsHubClient
      user={{ id: user.id, name: user.name, email: user.email }}
      initialProjects={projects}
      legacyEventCount={legacyEventCount}
      legacyServices={legacyServices}
    />
  );
}
