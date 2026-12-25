import { describe, expect, it } from "vitest";
import {
  extractTraceContext,
  formatTraceparent,
  generateEventId,
  generateSpanId,
  generateTraceId,
  isValidSpanId,
  isValidTraceId,
  parseTraceparent
} from "./ids.js";

function makeHeaders(entries: Record<string, string>) {
  const lower = new Map(Object.entries(entries).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower.get(name.toLowerCase()) ?? null };
}

describe("ids & traceparent", () => {
  it("generates valid non-zero W3C trace, span, and event IDs", () => {
    const traceId = generateTraceId();
    const spanId = generateSpanId();
    const eventId = generateEventId();

    expect(isValidTraceId(traceId)).toBe(true);
    expect(isValidSpanId(spanId)).toBe(true);
    expect(eventId).toMatch(/^[0-9a-f]{32}$/);
    expect(traceId).not.toBe(generateTraceId());
  });

  it("round-trips W3C traceparent headers accurately", () => {
    const traceId = generateTraceId();
    const spanId = generateSpanId();
    const header = formatTraceparent(traceId, spanId, true);
    const parsed = parseTraceparent(header);

    expect(parsed).toEqual({
      version: "00",
      traceId,
      spanId,
      traceFlags: 1,
      sampled: true
    });
  });

  it("rejects malformed, version ff, and all-zero traceparent headers", () => {
    expect(parseTraceparent("invalid")).toBeNull();
    expect(parseTraceparent(`ff-${"a".repeat(32)}-${"b".repeat(16)}-01`)).toBeNull();
    expect(parseTraceparent(`00-${"0".repeat(32)}-${"b".repeat(16)}-01`)).toBeNull();
    expect(parseTraceparent(`00-${"a".repeat(32)}-${"0".repeat(16)}-01`)).toBeNull();
  });

  it("extracts trace context with priority traceparent > x-trace-id > generated", () => {
    const tpTrace = generateTraceId();
    const tpSpan = generateSpanId();
    const otherTrace = generateTraceId();

    const fromTp = extractTraceContext(
      makeHeaders({
        traceparent: formatTraceparent(tpTrace, tpSpan, false),
        "x-trace-id": otherTrace,
        "x-session-id": "sess_123",
        "x-visitor-id": "vis_abc"
      })
    );
    expect(fromTp).toEqual({
      traceId: tpTrace,
      parentSpanId: tpSpan,
      sampled: false,
      sessionId: "sess_123",
      visitorId: "vis_abc",
      source: "traceparent"
    });

    const fromHeader = extractTraceContext(
      makeHeaders({
        "x-trace-id": otherTrace,
        "x-session-id": "bad\nsession\rinjection"
      })
    );
    expect(fromHeader.source).toBe("x-trace-id");
    expect(fromHeader.traceId).toBe(otherTrace);
    expect(fromHeader.sessionId).toBeUndefined();

    const generated = extractTraceContext(makeHeaders({}));
    expect(generated.source).toBe("generated");
    expect(isValidTraceId(generated.traceId)).toBe(true);
  });
});
