import { NextResponse } from "next/server";
import { validateWebhookUrl } from "@/lib/alerts";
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
  const project = await store.findProjectByIdForOwner(projectId, user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  return NextResponse.json({
    project: {
      id: project.id,
      name: project.name,
      slug: project.slug,
      keyPrefix: project.keyPrefix,
      allowedOrigins: project.allowedOrigins,
      createdAtMs: project.createdAtMs,
      alertEnabled: project.alertEnabled,
      alertWebhookUrl: project.alertWebhookUrl,
      alertErrorRateThreshold: project.alertErrorRateThreshold,
      alertP95ThresholdMs: project.alertP95ThresholdMs,
      lastAlertAtMs: project.lastAlertAtMs
    },
    connection: await store.getProjectConnectionStatus(project.id)
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await context.params;
  let body: {
    name?: unknown;
    allowedOrigins?: unknown;
    alertEnabled?: unknown;
    alertWebhookUrl?: unknown;
    alertErrorRateThreshold?: unknown;
    alertP95ThresholdMs?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const updates: {
    name?: string;
    allowedOrigins?: string[];
    alertEnabled?: boolean;
    alertWebhookUrl?: string | null;
    alertErrorRateThreshold?: number;
    alertP95ThresholdMs?: number;
  } = {};

  if (typeof body.name === "string" && body.name.trim().length >= 2) {
    updates.name = body.name.trim().slice(0, 60);
  }
  if (Array.isArray(body.allowedOrigins)) {
    updates.allowedOrigins = body.allowedOrigins
      .filter((x): x is string => typeof x === "string")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean);
  } else if (typeof body.allowedOrigins === "string") {
    updates.allowedOrigins = body.allowedOrigins
      .split(/[\n,]/)
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean);
  }
  if (typeof body.alertEnabled === "boolean") {
    updates.alertEnabled = body.alertEnabled;
  }
  if (body.alertWebhookUrl !== undefined) {
    if (body.alertWebhookUrl === null || body.alertWebhookUrl === "") {
      updates.alertWebhookUrl = null;
    } else if (typeof body.alertWebhookUrl === "string") {
      const check = validateWebhookUrl(body.alertWebhookUrl);
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
      updates.alertWebhookUrl = check.url;
    }
  }
  if (typeof body.alertErrorRateThreshold === "number" && Number.isFinite(body.alertErrorRateThreshold)) {
    updates.alertErrorRateThreshold = body.alertErrorRateThreshold;
  }
  if (typeof body.alertP95ThresholdMs === "number" && Number.isFinite(body.alertP95ThresholdMs)) {
    updates.alertP95ThresholdMs = body.alertP95ThresholdMs;
  }

  const { store } = getRuntime();
  const updated = await store.updateProject(projectId, user.id, updates);
  if (!updated) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  return NextResponse.json({
    project: {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      keyPrefix: updated.keyPrefix,
      allowedOrigins: updated.allowedOrigins,
      createdAtMs: updated.createdAtMs,
      alertEnabled: updated.alertEnabled,
      alertWebhookUrl: updated.alertWebhookUrl,
      alertErrorRateThreshold: updated.alertErrorRateThreshold,
      alertP95ThresholdMs: updated.alertP95ThresholdMs,
      lastAlertAtMs: updated.lastAlertAtMs
    }
  });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await context.params;
  const deleted = await getRuntime().store.deleteProject(projectId, user.id);
  if (!deleted) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
