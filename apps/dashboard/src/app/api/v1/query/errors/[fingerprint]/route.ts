import { getRuntime } from "@/lib/runtime";
import { handleQuery } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ fingerprint: string }> }
) {
  const { fingerprint } = await ctx.params;
  return handleQuery(req, "error", getRuntime(), fingerprint);
}
