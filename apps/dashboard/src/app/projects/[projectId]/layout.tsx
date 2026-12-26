import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ProjectShell } from "@/components/ProjectShell";
import { getRuntime } from "@/lib/runtime";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ProjectLayout({
  children,
  params
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const user = await requireUser();
  const { projectId } = await params;
  const { store } = getRuntime();

  const project = store.findProjectByIdForOwner(projectId, user.id);
  if (!project) notFound();

  const allProjects = store.listProjectsByOwner(user.id).map((p) => ({
    id: p.id,
    name: p.name,
    state: store.getProjectConnectionStatus(p.id).state
  }));

  const currentOption = allProjects.find((p) => p.id === project.id) ?? {
    id: project.id,
    name: project.name,
    state: store.getProjectConnectionStatus(project.id).state
  };

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0a0a0c]" />}>
      <ProjectShell project={currentOption} allProjects={allProjects} userName={user.name}>
        {children}
      </ProjectShell>
    </Suspense>
  );
}
