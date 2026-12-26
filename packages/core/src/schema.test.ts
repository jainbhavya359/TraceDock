import { describe, expect, it } from "vitest";
import {
  TRACEDOCK_PROTOCOL_VERSION,
  rateWebVital,
  validateBatch,
  validateEvent,
  type SpanEvent
} from "./schema";

function validSpan(overrides: Partial<SpanEvent> = {}): SpanEvent {
  return {
    v: TRACEDOCK_PROTOCOL_VERSION,
    event_id: "0123456789abcdef0123456789abcdef",
    type: "span",
    ts: Date.now(),
    service: "web-api",
    name: "GET /api/orders",
    kind: "http",
    start_ms: 1000,
    duration_ms: 42,
    status: "ok",
    http_method: "GET",
    route: "/api/orders",
    http_status: 200,
    ...overrides
  };
}

describe("schema validation", () => {
  it("accepts all five canonical event types", () => {
    const base = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: "0123456789abcdef0123456789abcdef",
      ts: 1700000000000,
      service: "demo"
    };

    expect(validateEvent(validSpan()).ok).toBe(true);
    expect(
      validateEvent({
        ...base,
        type: "error",
        error_name: "TypeError",
        message: "Cannot read properties of undefined",
        fingerprint: "abcdef0123456789",
        source: "server",
        handled: false
      }).ok
    ).toBe(true);
    expect(
      validateEvent({
        ...base,
        type: "page",
        action: "view",
        path: "/dashboard"
      }).ok
    ).toBe(true);
    expect(
      validateEvent({
        ...base,
        type: "vital",
        metric: "LCP",
        value: 1850,
        rating: "good",
        path: "/dashboard"
      }).ok
    ).toBe(true);
    expect(
      validateEvent({
        ...base,
        type: "custom",
        name: "invoice_exported",
        value: 1
      }).ok
    ).toBe(true);
  });

  it("rejects malformed or out-of-bounds events", () => {
    expect(validateEvent(null).ok).toBe(false);
    expect(validateEvent(validSpan({ v: 2 as 1 })).ok).toBe(false);
    expect(validateEvent(validSpan({ duration_ms: -5 })).ok).toBe(false);
    expect(validateEvent(validSpan({ http_status: 999 })).ok).toBe(false);
    expect(
      validateEvent(
        validSpan({
          attributes: { bad: "x".repeat(1200) }
        })
      ).ok
    ).toBe(false);
  });

  it("validates batch envelopes and enforces maxEvents", () => {
    const batch = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      sent_at: Date.now(),
      sdk: "@tracedock-dev/node@0.1.0",
      events: [validSpan(), validSpan({ event_id: "fedcba9876543210fedcba9876543210" })]
    };

    expect(validateBatch(batch).ok).toBe(true);
    expect(validateBatch({ ...batch, events: [] }).ok).toBe(false);
    expect(validateBatch(batch, { maxEvents: 1 }).ok).toBe(false);
  });

  it("rates Core Web Vitals according to standard thresholds", () => {
    expect(rateWebVital("LCP", 2200)).toBe("good");
    expect(rateWebVital("LCP", 3200)).toBe("needs-improvement");
    expect(rateWebVital("LCP", 4500)).toBe("poor");
    expect(rateWebVital("INP", 150)).toBe("good");
    expect(rateWebVital("CLS", 0.3)).toBe("poor");
  });
});
