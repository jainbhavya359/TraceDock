import { NextResponse } from "next/server";
import { generateProjectKey } from "@/lib/password";
import { getRuntime } from "@/lib/runtime";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await context.params;
  const { plaintext, prefix, hash } = generateProjectKey();
  const updated = await getRuntime().store.rotateProjectKey(projectId, user.id, hash, prefix);
  if (!updated) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  return NextResponse.json({
    keyPrefix: updated.keyPrefix,
    projectKey: plaintext
  });
}
