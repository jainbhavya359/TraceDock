import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ProjectSetupClient } from "@/components/ProjectSetupClient";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ProjectSetupPage({
  params
}: {
  params: Promise<{ projectId: string }>;
}) {
  const user = await requireUser();
  const { projectId } = await params;
  const { store } = getRuntime();

  const project = store.findProjectByIdForOwner(projectId, user.id);
  if (!project) notFound();

  const hdrs = await headers();
  const host = hdrs.get("host") ?? "localhost:3001";
  const proto = hdrs.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const ingestEndpoint = `${proto}://${host}/api/v1/ingest`;

  return (
    <ProjectSetupClient
      project={{
        id: project.id,
        name: project.name,
        slug: project.slug,
        keyPrefix: project.keyPrefix,
        allowedOrigins: project.allowedOrigins,
        alertEnabled: project.alertEnabled,
        alertWebhookUrl: project.alertWebhookUrl,
        alertErrorRateThreshold: project.alertErrorRateThreshold,
        alertP95ThresholdMs: project.alertP95ThresholdMs
      }}
      initialConnection={store.getProjectConnectionStatus(project.id)}
      initialServices={store.getServices(project.id)}
      ingestEndpoint={ingestEndpoint}
    />
  );
}
