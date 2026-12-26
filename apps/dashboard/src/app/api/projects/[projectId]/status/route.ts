import { NextResponse } from "next/server";
import { getRuntime } from "@/lib/runtime";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await context.params;
  const { store } = getRuntime();
  const project = store.findProjectByIdForOwner(projectId, user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  return NextResponse.json({
    projectId: project.id,
    connection: store.getProjectConnectionStatus(project.id),
    services: store.getServices(project.id)
  });
}
