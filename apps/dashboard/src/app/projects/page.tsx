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

  const rawProjects = await store.listProjectsByOwner(user.id);
  const projects = await Promise.all(
    rawProjects.map(async (p) => {
      const [connection, overview, pages] = await Promise.all([
        store.getProjectConnectionStatus(p.id, nowMs),
        store.getOverview({ ...range, projectId: p.id }),
        store.getPageMetrics({ ...range, projectId: p.id })
      ]);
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
    })
  );

  const legacyEventCount = await store.getLegacyEventCount();
  const legacyServices = legacyEventCount > 0 ? await store.getServices() : [];

  return (
    <ProjectsHubClient
      user={{ id: user.id, name: user.name, email: user.email }}
      initialProjects={projects}
      legacyEventCount={legacyEventCount}
      legacyServices={legacyServices}
    />
  );
}
