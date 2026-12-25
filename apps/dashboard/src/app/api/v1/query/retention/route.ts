import { getRuntime } from "@/lib/runtime";
import { handleQuery } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return handleQuery(req, "retention", getRuntime());
}
