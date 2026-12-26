import { NextResponse } from "next/server";
import { clearSessionCookieOptions, destroyCurrentSession, isSameOriginRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "Cross-origin request denied." }, { status: 403 });
  }
  await destroyCurrentSession();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearSessionCookieOptions(req));
  return res;
}
