import { NextResponse } from "next/server";
import { generateProjectKey, slugifyProjectName } from "@/lib/password";
import { getRuntime } from "@/lib/runtime";
import { buildSampleProjectEvents } from "@/lib/sample-data";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { store } = getRuntime();
  const { prefix, hash } = generateProjectKey();
  const name = "Sample Storefront";

  const project = await store.createProject({
    ownerId: user.id,
    name,
    slug: slugifyProjectName(name),
    keyHash: hash,
    keyPrefix: prefix,
    allowedOrigins: ["http://localhost:3000"]
  });

  const events = buildSampleProjectEvents();
  const inserted = await store.insertEvents(events, project.id);

  return NextResponse.json({ projectId: project.id, inserted }, { status: 201 });
}
