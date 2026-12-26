import { NextResponse } from "next/server";
import { generateProjectKey, slugifyProjectName } from "@/lib/password";
import { getRuntime } from "@/lib/runtime";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { name?: unknown; services?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const { store } = getRuntime();
  const legacyCount = await store.getLegacyEventCount();
  if (legacyCount === 0) {
    return NextResponse.json({ error: "No unowned local events to import." }, { status: 400 });
  }

  const name =
    typeof body.name === "string" && body.name.trim().length >= 2
      ? body.name.trim().slice(0, 60)
      : "Local Demo Project";
  const services = Array.isArray(body.services)
    ? body.services.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : undefined;

  const { prefix, hash } = generateProjectKey();
  const project = await store.createProject({
    ownerId: user.id,
    name,
    slug: slugifyProjectName(name),
    keyHash: hash,
    keyPrefix: prefix,
    allowedOrigins: ["http://localhost:3000", "http://localhost:3001"]
  });

  const imported = await store.assignLegacyEventsToProject(project.id, services);

  return NextResponse.json({ projectId: project.id, imported }, { status: 201 });
}
