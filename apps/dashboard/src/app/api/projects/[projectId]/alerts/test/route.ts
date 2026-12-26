import { NextResponse } from "next/server";
import { dispatchWebhookAlert, validateWebhookUrl } from "@/lib/alerts";
import { getRuntime } from "@/lib/runtime";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await context.params;
  const { store } = getRuntime();
  const project = await store.findProjectByIdForOwner(projectId, user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  let url = project.alertWebhookUrl;
  try {
    const body = (await req.json()) as { webhookUrl?: unknown };
    if (typeof body.webhookUrl === "string" && body.webhookUrl.trim()) {
      url = body.webhookUrl.trim();
    }
  } catch {
    // Allow empty body to test saved URL.
  }

  if (!url) {
    return NextResponse.json({ error: "Enter a webhook URL first." }, { status: 400 });
  }
  const check = validateWebhookUrl(url);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: 400 });
  }

  const result = await dispatchWebhookAlert(check.url, {
    project: project.name,
    reasons: ["Test notification from TraceDock"],
    errorRate: 0,
    p95LatencyMs: 0,
    totalRequests: 0,
    isTest: true
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error ?? `Webhook returned HTTP ${result.status ?? "error"}` },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true, status: result.status });
}
