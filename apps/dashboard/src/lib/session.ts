/**
 * @tracedock-dev/dashboard — Server-side cookie session & CSRF helpers.
 *
 * Security measures:
 * - Opaque 256-bit random session token stored in an `HttpOnly`, `SameSite=Lax` cookie.
 * - Database stores strictly the SHA-256 digest of the token (leaking the DB
 *   never grants active sessions).
 * - `Secure` flag activates automatically over HTTPS (including reverse proxies
 *   setting `x-forwarded-proto: https`), while still working on local HTTP.
 * - `isSameOriginRequest()` blocks cross-site POST attacks on cookie auth routes.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { generateSessionToken, hashToken } from "./password";
import { getRuntime } from "./runtime";
import type { UserRecord } from "./storage/types";

export const SESSION_COOKIE_NAME = "td_session";
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export function isHttpsRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === "production";
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https") return true;
  if (proto === "http") return false;
  return req.url.startsWith("https://");
}

export function isSameOriginRequest(req: Request): boolean {
  const origin = req.headers.get("origin");
  // Non-browser clients (curl/tests) omit Origin; browsers always send it on cross-origin POST.
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").toLowerCase();
    return Boolean(requestHost) && originHost === requestHost;
  } catch {
    return false;
  }
}

export function getClientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "local"
  );
}

export async function createUserSession(userId: string, req?: Request): Promise<{
  token: string;
  cookieOptions: {
    name: string;
    value: string;
    httpOnly: boolean;
    sameSite: "lax";
    secure: boolean;
    path: string;
    maxAge: number;
  };
}> {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const expiresAtMs = Date.now() + SESSION_TTL_MS;
  await getRuntime().store.createAuthSession({ tokenHash, userId, expiresAtMs });

  return {
    token,
    cookieOptions: {
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsRequest(req),
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000)
    }
  };
}

export async function getCurrentUser(): Promise<UserRecord | null> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;
  const tokenHash = hashToken(raw);
  return getRuntime().store.findUserBySessionTokenHash(tokenHash);
}

export async function requireUser(): Promise<UserRecord> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function destroyCurrentSession(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE_NAME)?.value;
  if (raw) {
    await getRuntime().store.deleteAuthSession(hashToken(raw));
  }
}

export function clearSessionCookieOptions(req?: Request) {
  return {
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttpsRequest(req),
    path: "/",
    maxAge: 0
  };
}
