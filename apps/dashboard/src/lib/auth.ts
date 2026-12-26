/**
 * @tracedock-dev/dashboard — Split API-key authentication & token-bucket rate limiting.
 *
 * Why split keys instead of one shared secret:
 * Browser code is public. A publishable ingest key MUST be write-only, origin-
 * checked, and tightly rate-limited so anyone reading DevTools cannot query
 * your dashboard or spoof server-only admin reads.
 *
 * Why hash keys with SHA-256 before `timingSafeEqual`:
 * Comparing fixed 32-byte digests prevents leaking key length or prefix via
 * timing side channels.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export type KeyScope = "public-ingest" | "server-ingest" | "read";

export interface AuthConfig {
  publicIngestKey: string | null;
  serverIngestKey: string | null;
  readKey: string | null;
  allowedOrigins: string[];
}

export interface AuthResult {
  ok: true;
  scope: KeyScope;
  keyFingerprint: string;
}

export interface AuthFailure {
  ok: false;
  status: 401 | 403;
  error: string;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function safeMatches(candidate: string, expected: string | null): boolean {
  if (!expected) return false;
  return timingSafeEqual(sha256(candidate), sha256(expected));
}

export function extractApiKey(headers: Headers): string | null {
  const direct = headers.get("x-tracedock-key")?.trim();
  if (direct) return direct;

  const auth = headers.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    if (token) return token;
  }
  return null;
}

export function isOriginAllowed(origin: string | null, allowedOrigins: string[]): boolean {
  if (!origin) return false;
  if (allowedOrigins.includes("*")) return true;
  const normalized = origin.trim().toLowerCase().replace(/\/$/, "");
  return allowedOrigins.some((o) => o.trim().toLowerCase().replace(/\/$/, "") === normalized);
}

/**
 * Authenticates an ingestion request (`public-ingest` or `server-ingest`).
 * Rejects `read` keys (principle of least privilege) and enforces Origin
 * allowlisting for browser `public-ingest` keys.
 */
export function authenticateIngest(
  headers: Headers,
  config: AuthConfig
): AuthResult | AuthFailure {
  const key = extractApiKey(headers);
  if (!key) {
    return { ok: false, status: 401, error: "Missing API key" };
  }

  const keyFingerprint = sha256(key).toString("hex").slice(0, 12);

  if (safeMatches(key, config.serverIngestKey)) {
    return { ok: true, scope: "server-ingest", keyFingerprint };
  }

  if (safeMatches(key, config.publicIngestKey)) {
    const origin = headers.get("origin");
    if (origin && !isOriginAllowed(origin, config.allowedOrigins)) {
      return { ok: false, status: 403, error: `Origin not allowed: ${origin}` };
    }
    return { ok: true, scope: "public-ingest", keyFingerprint };
  }

  return { ok: false, status: 401, error: "Invalid ingest API key" };
}

/**
 * Authenticates dashboard query endpoints. Accepts ONLY the `read` key.
 * If no `readKey` is configured in local dev, allows access so first-time
 * setup stays frictionless; in production always set `TRACEDOCK_READ_KEY`.
 */
export function authenticateRead(
  headers: Headers,
  config: AuthConfig
): AuthResult | AuthFailure {
  if (!config.readKey) {
    return { ok: true, scope: "read", keyFingerprint: "local-dev" };
  }

  const key = extractApiKey(headers);
  if (!key) {
    return { ok: false, status: 401, error: "Missing read API key" };
  }

  if (safeMatches(key, config.readKey)) {
    return {
      ok: true,
      scope: "read",
      keyFingerprint: sha256(key).toString("hex").slice(0, 12)
    };
  }

  return { ok: false, status: 401, error: "Invalid read API key" };
}

interface BucketState {
  tokens: number;
  lastRefillMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

/**
 * Simple in-memory token-bucket rate limiter with bounded key map eviction.
 * Prevents runaway client loops or abusive traffic from starving SQLite writes.
 */
export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, BucketState>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly maxBuckets: number;

  constructor(requestsPerMinute: number, maxBuckets = 5000) {
    this.capacity = Math.max(1, requestsPerMinute);
    this.refillPerMs = this.capacity / 60_000;
    this.maxBuckets = maxBuckets;
  }

  consume(bucketKey: string, nowMs = Date.now()): RateLimitDecision {
    let state = this.buckets.get(bucketKey);

    if (!state) {
      if (this.buckets.size >= this.maxBuckets) {
        // Evict oldest inserted entry to keep memory strictly bounded.
        const firstKey = this.buckets.keys().next().value;
        if (firstKey !== undefined) this.buckets.delete(firstKey);
      }
      state = { tokens: this.capacity, lastRefillMs: nowMs };
      this.buckets.set(bucketKey, state);
    } else {
      const elapsed = Math.max(0, nowMs - state.lastRefillMs);
      state.tokens = Math.min(this.capacity, state.tokens + elapsed * this.refillPerMs);
      state.lastRefillMs = nowMs;
    }

    if (state.tokens >= 1) {
      state.tokens -= 1;
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: Math.floor(state.tokens)
      };
    }

    const deficit = 1 - state.tokens;
    const retryAfterMs = deficit / this.refillPerMs;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      remaining: 0
    };
  }
}
