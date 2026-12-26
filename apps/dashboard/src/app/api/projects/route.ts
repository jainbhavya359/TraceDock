import { NextResponse } from "next/server";
import { generateProjectKey, slugifyProjectName } from "@/lib/password";
import { getRuntime } from "@/lib/runtime";
import { getCurrentUser } from "@/lib/session";
import { MS_PER_DAY } from "@/lib/storage/stats";

export const dynamic = "force-dynamic";

function parseOrigins(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input
      .filter((x): x is string => typeof x === "string")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean);
  }
  if (typeof input === "string") {
    return input
      .split(/[\n,]/)
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean);
  }
  return ["http://localhost:3000"];
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { store } = getRuntime();
  const projects = await store.listProjectsByOwner(user.id);
  const nowMs = Date.now();
  const range = { fromMs: nowMs - 7 * MS_PER_DAY, toMs: nowMs };

  const summaries = await Promise.all(
    projects.map(async (p) => {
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
        allowedOrigins: p.allowedOrigins,
        createdAtMs: p.createdAtMs,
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

  return NextResponse.json({
    projects: summaries,
    legacyEventCount: await store.getLegacyEventCount()
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { name?: unknown; allowedOrigins?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 60) {
    return NextResponse.json(
      { error: "Project name must be between 2 and 60 characters." },
      { status: 400 }
    );
  }

  const allowedOrigins = parseOrigins(body.allowedOrigins);
  const { plaintext, prefix, hash } = generateProjectKey();
  const { store } = getRuntime();

  const project = await store.createProject({
    ownerId: user.id,
    name,
    slug: slugifyProjectName(name),
    keyHash: hash,
    keyPrefix: prefix,
    allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : ["http://localhost:3000"]
  });

  return NextResponse.json(
    {
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
        keyPrefix: project.keyPrefix,
        allowedOrigins: project.allowedOrigins,
        createdAtMs: project.createdAtMs
      },
      // Shown once right after creation.
      projectKey: plaintext
    },
    { status: 201 }
  );
}
