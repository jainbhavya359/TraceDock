import { NextResponse } from "next/server";
import { hashPassword, verifyPassword } from "@/lib/password";
import { getRuntime } from "@/lib/runtime";
import { createUserSession, getClientIp, isSameOriginRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

// Precomputed dummy scrypt hash ensures missing-email checks take the same CPU
// work as wrong-password checks (prevents email-enumeration timing leaks).
const DUMMY_PASSWORD_HASH = hashPassword("tracedock-dummy-timing-guard-password");

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "Cross-origin request denied." }, { status: 403 });
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
  }

  const { store, loginRateLimiter } = getRuntime();
  const ip = getClientIp(req);
  const limit = loginRateLimiter.consume(`${ip}:${email}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute and try again." },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } }
    );
  }

  const existing = await store.findUserByEmail(email);
  const passwordOk = verifyPassword(password, existing?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!existing || !passwordOk) {
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }

  const { cookieOptions } = await createUserSession(existing.id, req);
  const res = NextResponse.json({
    user: {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      createdAtMs: existing.createdAtMs
    }
  });
  res.cookies.set(cookieOptions);
  return res;
}
