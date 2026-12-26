/**
 * @tracedock-dev/core — Canonical event schema & runtime validation.
 *
 * Why a single strict discriminated union shared by SDK + ingestion server:
 * 1. Prevents "unindexed metadata blob" sprawl (a major pain point in ad-hoc
 *    telemetry setups where fields change silently across routes).
 * 2. Lets the ingestion API validate payloads with zero extra schema library
 *    dependencies and reject malformed or oversized requests early.
 * 3. Separates high-signal typed columns (route, status, duration, fingerprint,
 *    session_id) from optional bounded `attributes`.
 */

export const TRACEDOCK_PROTOCOL_VERSION = 1 as const;

export type TelemetryValue = string | number | boolean | null;
export type TelemetryAttributes = Record<string, TelemetryValue>;

export type SpanKind = "http" | "db" | "external" | "internal";
export type SpanStatus = "ok" | "error";
export type ErrorSource = "server" | "browser";
export type PageAction = "view" | "exit" | "transition";
export type VitalMetric = "LCP" | "INP" | "CLS" | "TTFB" | "FCP";
export type VitalRating = "good" | "needs-improvement" | "poor";

export interface BaseTelemetryEvent {
  v: typeof TRACEDOCK_PROTOCOL_VERSION;
  event_id: string;
  ts: number;
  service: string;
  env?: string;
  release?: string;
  trace_id?: string;
  span_id?: string;
  parent_span_id?: string;
  session_id?: string;
  visitor_id?: string;
  user_id?: string;
  attributes?: TelemetryAttributes;
}

export interface SpanEvent extends BaseTelemetryEvent {
  type: "span";
  name: string;
  kind: SpanKind;
  start_ms: number;
  duration_ms: number;
  status: SpanStatus;
  http_method?: string;
  route?: string;
  http_status?: number;
  db_system?: string;
  db_collection?: string;
  db_operation?: string;
  external_host?: string;
  error_message?: string;
  fingerprint?: string;
}

export interface ErrorEvent extends BaseTelemetryEvent {
  type: "error";
  error_name: string;
  message: string;
  stack?: string;
  fingerprint: string;
  source: ErrorSource;
  route?: string;
  url?: string;
  http_status?: number;
  handled: boolean;
}

export interface PageEvent extends BaseTelemetryEvent {
  type: "page";
  action: PageAction;
  path: string;
  referrer?: string;
  duration_ms?: number;
  exit_reason?: string;
}

export interface VitalEvent extends BaseTelemetryEvent {
  type: "vital";
  metric: VitalMetric;
  value: number;
  rating: VitalRating;
  path: string;
}

export interface CustomEvent extends BaseTelemetryEvent {
  type: "custom";
  name: string;
  value?: number;
}

export type TelemetryEvent = SpanEvent | ErrorEvent | PageEvent | VitalEvent | CustomEvent;

export interface IngestBatch {
  v: typeof TRACEDOCK_PROTOCOL_VERSION;
  sent_at: number;
  sdk: string;
  events: TelemetryEvent[];
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export const MAX_ATTRIBUTES_PER_EVENT = 40;
export const MAX_ATTRIBUTE_KEY_LENGTH = 64;
export const MAX_ATTRIBUTE_STRING_LENGTH = 1024;
export const MAX_STACK_LENGTH = 12_000;
export const MAX_MESSAGE_LENGTH = 2048;

const SPAN_KINDS = new Set<SpanKind>(["http", "db", "external", "internal"]);
const SPAN_STATUSES = new Set<SpanStatus>(["ok", "error"]);
const ERROR_SOURCES = new Set<ErrorSource>(["server", "browser"]);
const PAGE_ACTIONS = new Set<PageAction>(["view", "exit", "transition"]);
const VITAL_METRICS = new Set<VitalMetric>(["LCP", "INP", "CLS", "TTFB", "FCP"]);
const VITAL_RATINGS = new Set<VitalRating>(["good", "needs-improvement", "poor"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, maxLen: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLen;
}

function isOptionalString(value: unknown, maxLen: number): boolean {
  return value === undefined || (typeof value === "string" && value.length <= maxLen);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isValidAttributes(value: unknown): value is TelemetryAttributes | undefined {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;

  const entries = Object.entries(value);
  if (entries.length > MAX_ATTRIBUTES_PER_EVENT) return false;

  for (const [key, v] of entries) {
    if (key.length === 0 || key.length > MAX_ATTRIBUTE_KEY_LENGTH) return false;
    if (v === null || typeof v === "boolean") continue;
    if (typeof v === "number" && Number.isFinite(v)) continue;
    if (typeof v === "string" && v.length <= MAX_ATTRIBUTE_STRING_LENGTH) continue;
    return false;
  }
  return true;
}

/**
 * Classifies a Web Vital value using Google's Core Web Vitals thresholds.
 */
export function rateWebVital(metric: VitalMetric, value: number): VitalRating {
  switch (metric) {
    case "LCP":
      return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
    case "INP":
      return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
    case "CLS":
      return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
    case "TTFB":
      return value <= 800 ? "good" : value <= 1800 ? "needs-improvement" : "poor";
    case "FCP":
      return value <= 1800 ? "good" : value <= 3000 ? "needs-improvement" : "poor";
  }
}

/**
 * Validates a single untrusted telemetry event without throwing.
 * Used both on the ingestion boundary and in unit/integration tests.
 */
export function validateEvent(input: unknown): ValidationResult<TelemetryEvent> {
  if (!isRecord(input)) {
    return { ok: false, error: "Event must be a plain object" };
  }
  if (input.v !== TRACEDOCK_PROTOCOL_VERSION) {
    return { ok: false, error: `Unsupported protocol version: ${String(input.v)}` };
  }
  if (!isNonEmptyString(input.event_id, 64)) {
    return { ok: false, error: "Invalid or missing event_id" };
  }
  if (!isFiniteNonNegative(input.ts)) {
    return { ok: false, error: "Invalid or missing timestamp ts" };
  }
  if (!isNonEmptyString(input.service, 100)) {
    return { ok: false, error: "Invalid or missing service name" };
  }
  if (
    !isOptionalString(input.env, 64) ||
    !isOptionalString(input.release, 64) ||
    !isOptionalString(input.trace_id, 64) ||
    !isOptionalString(input.span_id, 64) ||
    !isOptionalString(input.parent_span_id, 64) ||
    !isOptionalString(input.session_id, 128) ||
    !isOptionalString(input.visitor_id, 128) ||
    !isOptionalString(input.user_id, 128)
  ) {
    return { ok: false, error: "One or more optional base identifier fields are invalid" };
  }
  if (!isValidAttributes(input.attributes)) {
    return { ok: false, error: "Event attributes must be bounded primitive key-value pairs" };
  }

  switch (input.type) {
    case "span": {
      if (!isNonEmptyString(input.name, 256)) {
        return { ok: false, error: "Span name is required" };
      }
      if (typeof input.kind !== "string" || !SPAN_KINDS.has(input.kind as SpanKind)) {
        return { ok: false, error: "Invalid span kind" };
      }
      if (!isFiniteNonNegative(input.start_ms) || !isFiniteNonNegative(input.duration_ms)) {
        return { ok: false, error: "Span start_ms and duration_ms must be non-negative numbers" };
      }
      if (typeof input.status !== "string" || !SPAN_STATUSES.has(input.status as SpanStatus)) {
        return { ok: false, error: "Invalid span status" };
      }
      if (
        !isOptionalString(input.http_method, 16) ||
        !isOptionalString(input.route, 256) ||
        !isOptionalString(input.db_system, 32) ||
        !isOptionalString(input.db_collection, 128) ||
        !isOptionalString(input.db_operation, 64) ||
        !isOptionalString(input.external_host, 256) ||
        !isOptionalString(input.error_message, MAX_MESSAGE_LENGTH) ||
        !isOptionalString(input.fingerprint, 64)
      ) {
        return { ok: false, error: "One or more span string fields are invalid" };
      }
      if (
        input.http_status !== undefined &&
        (typeof input.http_status !== "number" ||
          !Number.isInteger(input.http_status) ||
          input.http_status < 100 ||
          input.http_status > 599)
      ) {
        return { ok: false, error: "Invalid span http_status" };
      }
      return { ok: true, value: input as unknown as SpanEvent };
    }

    case "error": {
      if (!isNonEmptyString(input.error_name, 128)) {
        return { ok: false, error: "Error error_name is required" };
      }
      if (typeof input.message !== "string" || input.message.length > MAX_MESSAGE_LENGTH) {
        return { ok: false, error: "Invalid error message" };
      }
      if (!isNonEmptyString(input.fingerprint, 64)) {
        return { ok: false, error: "Error fingerprint is required" };
      }
      if (typeof input.source !== "string" || !ERROR_SOURCES.has(input.source as ErrorSource)) {
        return { ok: false, error: "Invalid error source" };
      }
      if (typeof input.handled !== "boolean") {
        return { ok: false, error: "Error handled flag must be boolean" };
      }
      if (
        !isOptionalString(input.stack, MAX_STACK_LENGTH) ||
        !isOptionalString(input.route, 256) ||
        !isOptionalString(input.url, 512)
      ) {
        return { ok: false, error: "One or more error string fields are invalid" };
      }
      if (
        input.http_status !== undefined &&
        (typeof input.http_status !== "number" ||
          !Number.isInteger(input.http_status) ||
          input.http_status < 100 ||
          input.http_status > 599)
      ) {
        return { ok: false, error: "Invalid error http_status" };
      }
      return { ok: true, value: input as unknown as ErrorEvent };
    }

    case "page": {
      if (typeof input.action !== "string" || !PAGE_ACTIONS.has(input.action as PageAction)) {
        return { ok: false, error: "Invalid page action" };
      }
      if (!isNonEmptyString(input.path, 512)) {
        return { ok: false, error: "Page path is required" };
      }
      if (
        !isOptionalString(input.referrer, 512) ||
        !isOptionalString(input.exit_reason, 64)
      ) {
        return { ok: false, error: "Invalid page optional string field" };
      }
      if (input.duration_ms !== undefined && !isFiniteNonNegative(input.duration_ms)) {
        return { ok: false, error: "Page duration_ms must be non-negative" };
      }
      return { ok: true, value: input as unknown as PageEvent };
    }

    case "vital": {
      if (typeof input.metric !== "string" || !VITAL_METRICS.has(input.metric as VitalMetric)) {
        return { ok: false, error: "Invalid vital metric" };
      }
      if (!isFiniteNonNegative(input.value)) {
        return { ok: false, error: "Vital value must be a non-negative finite number" };
      }
      if (typeof input.rating !== "string" || !VITAL_RATINGS.has(input.rating as VitalRating)) {
        return { ok: false, error: "Invalid vital rating" };
      }
      if (!isNonEmptyString(input.path, 512)) {
        return { ok: false, error: "Vital path is required" };
      }
      return { ok: true, value: input as unknown as VitalEvent };
    }

    case "custom": {
      if (!isNonEmptyString(input.name, 128)) {
        return { ok: false, error: "Custom event name is required" };
      }
      if (
        input.value !== undefined &&
        (typeof input.value !== "number" || !Number.isFinite(input.value))
      ) {
        return { ok: false, error: "Custom event value must be a finite number" };
      }
      return { ok: true, value: input as unknown as CustomEvent };
    }

    default:
      return { ok: false, error: `Unknown event type: ${String(input.type)}` };
  }
}

export interface ValidateBatchOptions {
  maxEvents?: number;
}

/**
 * Validates an incoming ingestion batch envelope and every event inside it.
 */
export function validateBatch(
  input: unknown,
  options: ValidateBatchOptions = {}
): ValidationResult<IngestBatch> {
  const maxEvents = options.maxEvents ?? 200;

  if (!isRecord(input)) {
    return { ok: false, error: "Batch payload must be a JSON object" };
  }
  if (input.v !== TRACEDOCK_PROTOCOL_VERSION) {
    return { ok: false, error: `Unsupported batch version: ${String(input.v)}` };
  }
  if (!isFiniteNonNegative(input.sent_at)) {
    return { ok: false, error: "Batch sent_at must be a non-negative timestamp" };
  }
  if (!isNonEmptyString(input.sdk, 100)) {
    return { ok: false, error: "Batch sdk identifier is required" };
  }
  if (!Array.isArray(input.events)) {
    return { ok: false, error: "Batch events must be an array" };
  }
  if (input.events.length === 0) {
    return { ok: false, error: "Batch events array cannot be empty" };
  }
  if (input.events.length > maxEvents) {
    return { ok: false, error: `Batch exceeds maximum of ${maxEvents} events` };
  }

  const events: TelemetryEvent[] = [];
  for (let i = 0; i < input.events.length; i++) {
    const result = validateEvent(input.events[i]);
    if (!result.ok) {
      return { ok: false, error: `events[${i}]: ${result.error}` };
    }
    events.push(result.value);
  }

  return {
    ok: true,
    value: {
      v: TRACEDOCK_PROTOCOL_VERSION,
      sent_at: input.sent_at,
      sdk: input.sdk,
      events
    }
  };
}
