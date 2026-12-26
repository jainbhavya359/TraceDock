/**
 * @tracedock-dev/dashboard — Password hashing & cryptographically random tokens.
 *
 * Uses only Node's built-in `node:crypto` (zero external dependencies).
 * Passwords use salted `scrypt` verified with `timingSafeEqual`; session tokens
 * and project ingest keys are stored strictly as SHA-256 digests.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const SCRYPT_KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEY_LEN).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, "hex");
    const actual = scryptSync(password, salt, expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function generateProjectKey(): { plaintext: string; prefix: string; hash: string } {
  const secret = randomBytes(24).toString("hex");
  const plaintext = `td_prj_${secret}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 14),
    hash: hashToken(plaintext)
  };
}

export function slugifyProjectName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned || "project";
}
