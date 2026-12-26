/**
 * @tracedock-dev/core — Privacy & secret redaction engine.
 *
 * Why redact *inside the SDK before events leave the host process*:
 * Secrets (passwords, Bearer tokens, cookies, API keys, PII) should never even
 * hit the network or sit inside the observability database. Treating redaction
 * as a default-on pipeline stage prevents accidental leaks from `...metadata`
 * spreads or uncaught error messages.
 */
import type { TelemetryAttributes, TelemetryEvent, TelemetryValue } from "./schema";

export const REDACTED = "[REDACTED]";

const DEFAULT_SENSITIVE_KEYS = [
  "password",
  "passwd",
  "pwd",
  "secret",
  "token",
  "apikey",
  "authorization",
  "proxyauthorization",
  "cookie",
  "setcookie",
  "session",
  "sessionid",
  "jwt",
  "bearer",
  "privatekey",
  "clientsecret",
  "accesskey",
  "creditcard",
  "cardnumber",
  "cvv",
  "cvc",
  "ssn",
  "taxid"
];

export interface RedactionOptions {
  /** Additional key names (normalized: lowercased, punctuation stripped) to redact. */
  extraSensitiveKeys?: string[];
  /** Scrub email addresses inside string values (default: true). */
  redactEmails?: boolean;
  /** Scrub Luhn-valid 13-19 digit payment card numbers inside strings (default: true). */
  redactCreditCards?: boolean;
  /** Scrub sensitive query parameters in URLs (default: true). */
  redactQueryParams?: boolean;
  /** Max recursion depth when sanitizing arbitrary objects (default: 6). */
  maxDepth?: number;
  /** Max string length before truncation (default: 2048). */
  maxStringLength?: number;
  /** Max array entries preserved during object sanitization (default: 50). */
  maxArrayLength?: number;
}

const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const KNOWN_SECRET_PREFIX_RE =
  /\b(?:sk_live|sk_test|rk_live|rk_test|td_srv|td_read|td_pub|ghp|gho|github_pat|xoxb|xoxp)_[A-Za-z0-9_-]{12,}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CARD_CANDIDATE_RE = /\b(?:\d[ -]?){13,19}\b/g;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function buildSensitiveKeySet(extra?: string[]): Set<string> {
  const set = new Set<string>(DEFAULT_SENSITIVE_KEYS);
  if (extra) {
    for (const k of extra) {
      const normalized = normalizeKey(k);
      if (normalized) set.add(normalized);
    }
  }
  return set;
}

function isSensitiveKey(key: string, sensitiveKeys: Set<string>): boolean {
  const norm = normalizeKey(key);
  if (!norm) return false;
  if (sensitiveKeys.has(norm)) return true;
  // Match compound keys like `user_password`, `stripeApiKey`, `x-auth-token`.
  // Note: avoid flagging `session_id` as a top-level event field; callers pass
  // arbitrary metadata/headers into redactValue/redactHeaders where checking
  // substrings protects credentials cleanly.
  for (const sensitive of sensitiveKeys) {
    if (sensitive.length >= 5 && norm.includes(sensitive)) {
      return true;
    }
  }
  return false;
}

/**
 * Luhn checksum prevents false-positive redaction of harmless numeric IDs
 * (timestamps, invoice totals, order IDs) that happen to have 13+ digits.
 */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Scrubs secret patterns inside a single string and caps its length.
 */
export function redactString(input: string, options: RedactionOptions = {}): string {
  const redactEmails = options.redactEmails ?? true;
  const redactCards = options.redactCreditCards ?? true;
  const redactQueryParams = options.redactQueryParams ?? true;
  const maxStringLength = options.maxStringLength ?? 2048;

  let out = input
    .replace(BEARER_RE, `Bearer ${REDACTED}`)
    .replace(JWT_RE, REDACTED)
    .replace(KNOWN_SECRET_PREFIX_RE, REDACTED);

  if (redactQueryParams && out.includes("?")) {
    const sensitiveKeys = buildSensitiveKeySet(options.extraSensitiveKeys);
    out = out.replace(/([?&])([^=&#]+)=([^&#]*)/g, (full, sep: string, rawKey: string) => {
      if (isSensitiveKey(rawKey, sensitiveKeys)) {
        return `${sep}${rawKey}=${REDACTED}`;
      }
      return full;
    });
  }

  if (redactEmails) {
    out = out.replace(EMAIL_RE, REDACTED);
  }

  if (redactCards) {
    out = out.replace(CARD_CANDIDATE_RE, (candidate) => {
      const digits = candidate.replace(/[ -]/g, "");
      if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
        return REDACTED;
      }
      return candidate;
    });
  }

  if (out.length > maxStringLength) {
    const suffix = "...[truncated]";
    if (maxStringLength > suffix.length) {
      out = `${out.slice(0, maxStringLength - suffix.length)}${suffix}`;
    } else {
      out = out.slice(0, maxStringLength);
    }
  }

  return out;
}

/**
 * Recursively redacts any unknown JS value safely (handles circular refs,
 * depth caps, Error objects, and oversized arrays).
 */
export function redactValue(
  value: unknown,
  options: RedactionOptions = {},
  _depth = 0,
  _seen: WeakSet<object> = new WeakSet()
): unknown {
  const maxDepth = options.maxDepth ?? 6;
  const maxArrayLength = options.maxArrayLength ?? 50;
  const sensitiveKeys = buildSensitiveKeySet(options.extraSensitiveKeys);

  if (value === null || value === undefined) return value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return redactString(value, options);
  if (typeof value === "function" || typeof value === "symbol") return `[${typeof value}]`;

  if (typeof value !== "object") return String(value);

  if (_seen.has(value)) return "[Circular]";
  if (_depth >= maxDepth) return "[MaxDepth]";
  _seen.add(value);

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }

  if (value instanceof Error) {
    const out: Record<string, unknown> = {
      name: value.name,
      message: redactString(value.message, options)
    };
    if (value.stack) {
      out.stack = redactString(value.stack, {
        ...options,
        maxStringLength: Math.max(options.maxStringLength ?? 2048, 8192)
      });
    }
    return out;
  }

  if (Array.isArray(value)) {
    const capped = value.slice(0, maxArrayLength);
    const result = capped.map((item) => redactValue(item, options, _depth + 1, _seen));
    if (value.length > maxArrayLength) {
      result.push(`[+${value.length - maxArrayLength} more]`);
    }
    return result;
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key, sensitiveKeys)) {
      out[key] = REDACTED;
    } else {
      out[key] = redactValue(entry, options, _depth + 1, _seen);
    }
  }
  return out;
}

/**
 * Redacts HTTP headers (plain object or Headers-like iterable).
 */
export function redactHeaders(
  headers: Record<string, string | string[] | undefined> | Iterable<[string, string]>,
  options: RedactionOptions = {}
): Record<string, string> {
  const sensitiveKeys = buildSensitiveKeySet(options.extraSensitiveKeys);
  const out: Record<string, string> = {};

  const entries: Iterable<[string, string | string[] | undefined]> =
    Symbol.iterator in headers ? headers : Object.entries(headers);

  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.toLowerCase();
    if (rawValue === undefined) continue;
    if (isSensitiveKey(key, sensitiveKeys)) {
      out[key] = REDACTED;
      continue;
    }
    const str = Array.isArray(rawValue) ? rawValue.join(", ") : rawValue;
    out[key] = redactString(str, options);
  }
  return out;
}

/**
 * Redacts a typed `TelemetryAttributes` map into safe primitive values.
 */
export function redactAttributes(
  attrs: TelemetryAttributes | undefined,
  options: RedactionOptions = {}
): TelemetryAttributes | undefined {
  if (!attrs) return undefined;
  const sensitiveKeys = buildSensitiveKeySet(options.extraSensitiveKeys);
  const out: TelemetryAttributes = {};

  for (const [key, val] of Object.entries(attrs)) {
    if (isSensitiveKey(key, sensitiveKeys)) {
      out[key] = REDACTED;
      continue;
    }
    if (typeof val === "string") {
      out[key] = redactString(val, { ...options, maxStringLength: 1024 });
    } else {
      out[key] = val as TelemetryValue;
    }
  }
  return out;
}

/**
 * Applies redaction across a full `TelemetryEvent` before queueing/sending.
 * Preserves correlation identifiers (`session_id`, `trace_id`, `visitor_id`)
 * while scrubbing messages, stacks, URLs, referrers, and attributes.
 */
export function redactEvent<T extends TelemetryEvent>(
  event: T,
  options: RedactionOptions = {}
): T {
  const cloned = { ...event };

  if (cloned.attributes) {
    const sanitized = redactAttributes(cloned.attributes, options);
    if (sanitized) cloned.attributes = sanitized;
  }

  switch (cloned.type) {
    case "error":
      cloned.message = redactString(cloned.message, options);
      if (cloned.stack) {
        cloned.stack = redactString(cloned.stack, {
          ...options,
          maxStringLength: 12_000
        });
      }
      if (cloned.url) {
        cloned.url = redactString(cloned.url, options);
      }
      break;
    case "span":
      if (cloned.error_message) {
        cloned.error_message = redactString(cloned.error_message, options);
      }
      break;
    case "page":
      cloned.path = redactString(cloned.path, options);
      if (cloned.referrer) {
        cloned.referrer = redactString(cloned.referrer, options);
      }
      break;
    case "vital":
      cloned.path = redactString(cloned.path, options);
      break;
    case "custom":
      break;
  }

  return cloned;
}
