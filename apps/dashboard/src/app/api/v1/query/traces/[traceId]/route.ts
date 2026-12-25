import { getRuntime } from "@/lib/runtime";
import { handleQuery } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ traceId: string }> }
) {
  const { traceId } = await ctx.params;
  return handleQuery(req, "trace", getRuntime(), traceId);
}
