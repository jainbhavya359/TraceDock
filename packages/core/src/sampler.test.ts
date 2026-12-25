import { describe, expect, it } from "vitest";
import { isTraceSampled, shouldSampleEvent } from "./sampler.js";
import { TRACEDOCK_PROTOCOL_VERSION, type ErrorEvent, type SpanEvent } from "./schema.js";

function span(overrides: Partial<SpanEvent> = {}): SpanEvent {
  return {
    v: TRACEDOCK_PROTOCOL_VERSION,
    event_id: "0123456789abcdef0123456789abcdef",
    type: "span",
    ts: Date.now(),
    service: "api",
    name: "GET /api/items",
    kind: "http",
    start_ms: 0,
    duration_ms: 25,
    status: "ok",
    route: "/api/items",
    trace_id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ...overrides
  };
}

describe("sampler", () => {
  it("keeps sampling decisions deterministic for a given trace_id", () => {
    const first = isTraceSampled("1234567890abcdef1234567890abcdef", 0.25);
    for (let i = 0; i < 10; i++) {
      expect(isTraceSampled("1234567890abcdef1234567890abcdef", 0.25)).toBe(first);
    }
  });

  it("always keeps errors and slow spans even when sampleRate is 0", () => {
    const err: ErrorEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: "0123456789abcdef0123456789abcdef",
      type: "error",
      ts: Date.now(),
      service: "api",
      error_name: "Error",
      message: "boom",
      fingerprint: "0123456789abcdef",
      source: "server",
      handled: false
    };

    expect(shouldSampleEvent(err, { sampleRate: 0 })).toBe(true);
    expect(shouldSampleEvent(span({ status: "error" }), { sampleRate: 0 })).toBe(true);
    expect(shouldSampleEvent(span({ duration_ms: 750 }), { sampleRate: 0, slowSpanThresholdMs: 500 })).toBe(true);
    expect(shouldSampleEvent(span({ duration_ms: 20 }), { sampleRate: 0 })).toBe(false);
  });

  it("ignores noisy routes unless they error and honors alwaysKeepRoutes", () => {
    expect(shouldSampleEvent(span({ route: "/_next/static/chunk.js" }), { sampleRate: 1 })).toBe(false);
    expect(shouldSampleEvent(span({ route: "/api/health" }), { ignoreRoutes: ["/api/health"] })).toBe(false);
    expect(shouldSampleEvent(span({ route: "/api/health", status: "error" }), { ignoreRoutes: ["/api/health"] })).toBe(true);
    expect(
      shouldSampleEvent(span({ route: "/api/checkout" }), {
        sampleRate: 0,
        alwaysKeepRoutes: ["/api/checkout"]
      })
    ).toBe(true);
  });
});
