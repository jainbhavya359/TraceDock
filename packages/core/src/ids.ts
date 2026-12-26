/**
 * @tracedock-dev/core — Trace IDs & W3C `traceparent` utilities.
 *
 * Why W3C Trace Context (`traceparent`):
 * Using the standard `00-<trace_id>-<span_id>-<flags>` header format makes
 * TraceDock interoperable with OpenTelemetry proxies, CDNs, and gateways while
 * keeping our own code tiny and dependency-free.
 *
 * Why `globalThis.crypto.getRandomValues` instead of `node:crypto`:
 * Keeps `@tracedock-dev/core` 100% runtime-agnostic (Node 22, Edge, browsers, Bun)
 * with zero conditional imports.
 */

export const TRACE_ID_LENGTH = 32;
export const SPAN_ID_LENGTH = 16;

const TRACE_ID_RE = /^[0-9a-f]{32}$/;
const SPAN_ID_RE = /^[0-9a-f]{16}$/;
const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const ALL_ZERO_TRACE = /^0+$/;
const ALL_ZERO_SPAN = /^0+$/;

export interface ParsedTraceparent {
  version: string;
  traceId: string;
  spanId: string;
  traceFlags: number;
  sampled: boolean;
}

export interface ExtractedTraceContext {
  traceId: string;
  parentSpanId?: string;
  sampled?: boolean;
  sessionId?: string;
  visitorId?: string;
  source: "traceparent" | "x-trace-id" | "generated";
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    // Fallback only for stripped JS runtimes without Web Crypto.
    for (let i = 0; i < byteCount; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Generates a W3C-compliant 128-bit lowercase hex trace ID (never all zeros).
 */
export function generateTraceId(): string {
  let id = randomHex(16);
  // W3C spec forbids all-zero IDs; practically impossible, guarded for correctness.
  if (ALL_ZERO_TRACE.test(id)) {
    id = "0".repeat(31) + "1";
  }
  return id;
}

/**
 * Generates a W3C-compliant 64-bit lowercase hex span ID (never all zeros).
 */
export function generateSpanId(): string {
  let id = randomHex(8);
  if (ALL_ZERO_SPAN.test(id)) {
    id = "0".repeat(15) + "1";
  }
  return id;
}

/**
 * Generates a compact unique event identifier (128-bit hex).
 */
export function generateEventId(): string {
  return randomHex(16);
}

export function isValidTraceId(value: string | null | undefined): value is string {
  return typeof value === "string" && TRACE_ID_RE.test(value) && !ALL_ZERO_TRACE.test(value);
}

export function isValidSpanId(value: string | null | undefined): value is string {
  return typeof value === "string" && SPAN_ID_RE.test(value) && !ALL_ZERO_SPAN.test(value);
}

/**
 * Parses a W3C `traceparent` header. Returns `null` when absent or invalid so
 * malformed client headers can never crash or corrupt request tracing.
 */
export function parseTraceparent(header: string | null | undefined): ParsedTraceparent | null {
  if (typeof header !== "string") return null;
  const trimmed = header.trim();
  const match = TRACEPARENT_RE.exec(trimmed);
  if (!match) return null;

  const version = (match[1] ?? "").toLowerCase();
  const traceId = (match[2] ?? "").toLowerCase();
  const spanId = (match[3] ?? "").toLowerCase();
  const flagsHex = match[4] ?? "00";

  // Spec: version "ff" is reserved/invalid; all-zero IDs are invalid.
  if (version === "ff" || !isValidTraceId(traceId) || !isValidSpanId(spanId)) {
    return null;
  }

  const traceFlags = Number.parseInt(flagsHex, 16);
  return {
    version,
    traceId,
    spanId,
    traceFlags,
    sampled: (traceFlags & 0x01) === 0x01
  };
}

/**
 * Formats a W3C `traceparent` header for outbound HTTP calls.
 */
export function formatTraceparent(traceId: string, spanId: string, sampled = true): string {
  const safeTrace = isValidTraceId(traceId) ? traceId : generateTraceId();
  const safeSpan = isValidSpanId(spanId) ? spanId : generateSpanId();
  const flags = sampled ? "01" : "00";
  return `00-${safeTrace}-${safeSpan}-${flags}`;
}

/**
 * Normalizes a non-W3C `x-trace-id` header into a safe bounded string or
 * upgrades it when it already matches the 32-hex format.
 */
function sanitizeIncomingId(value: string | null | undefined, maxLen = 64): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return undefined;
  // Restrict to safe URL/header token chars to prevent log injection.
  if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return undefined;
  return trimmed;
}

export interface HeaderReader {
  get(name: string): string | null | undefined;
}

/**
 * Extracts trace + session correlation context from incoming HTTP headers.
 * Priority: valid W3C `traceparent` -> `x-trace-id` -> fresh generated trace ID.
 */
export function extractTraceContext(headers: HeaderReader): ExtractedTraceContext {
  const sessionId = sanitizeIncomingId(headers.get("x-session-id"));
  const visitorId = sanitizeIncomingId(headers.get("x-visitor-id"));

  const parsed = parseTraceparent(headers.get("traceparent"));
  if (parsed) {
    const ctx: ExtractedTraceContext = {
      traceId: parsed.traceId,
      parentSpanId: parsed.spanId,
      sampled: parsed.sampled,
      source: "traceparent"
    };
    if (sessionId) ctx.sessionId = sessionId;
    if (visitorId) ctx.visitorId = visitorId;
    return ctx;
  }

  const rawTraceId = headers.get("x-trace-id")?.trim().toLowerCase();
  if (isValidTraceId(rawTraceId)) {
    const ctx: ExtractedTraceContext = {
      traceId: rawTraceId,
      source: "x-trace-id"
    };
    if (sessionId) ctx.sessionId = sessionId;
    if (visitorId) ctx.visitorId = visitorId;
    return ctx;
  }

  const ctx: ExtractedTraceContext = {
    traceId: generateTraceId(),
    source: "generated"
  };
  if (sessionId) ctx.sessionId = sessionId;
  if (visitorId) ctx.visitorId = visitorId;
  return ctx;
}
