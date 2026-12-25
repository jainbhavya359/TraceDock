import { getRuntime } from "@/lib/runtime";
import { handleCorsPreflight, handleIngest } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleIngest(req, getRuntime());
}

export function OPTIONS(req: Request) {
  return handleCorsPreflight(req, getRuntime().config);
}
