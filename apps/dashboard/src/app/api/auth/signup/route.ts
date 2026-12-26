import { NextResponse } from "next/server";
import { hashPassword } from "@/lib/password";
import { getRuntime } from "@/lib/runtime";
import { createUserSession, getClientIp, isSameOriginRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: "Cross-origin request denied." }, { status: 403 });
  }

  const { store, signupRateLimiter } = getRuntime();
  const ip = getClientIp(req);
  const limit = signupRateLimiter.consume(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many sign-up attempts. Please try again in a minute." },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } }
    );
  }

  let body: { name?: unknown; email?: unknown; password?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (name.length < 2 || name.length > 80) {
    return NextResponse.json({ error: "Please enter your name (2–80 characters)." }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }
  if (password.length < 8 || password.length > 128) {
    return NextResponse.json({ error: "Password must be 8–128 characters." }, { status: 400 });
  }

  if (await store.findUserByEmail(email)) {
    return NextResponse.json(
      { error: "An account with that email already exists. Please sign in instead." },
      { status: 409 }
    );
  }

  const user = await store.createUser({
    email,
    name,
    passwordHash: hashPassword(password)
  });

  const { cookieOptions } = await createUserSession(user.id, req);
  const res = NextResponse.json({ user }, { status: 201 });
  res.cookies.set(cookieOptions);
  return res;
}
