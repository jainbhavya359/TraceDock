import { describe, expect, it } from "vitest";
import {
  REDACTED,
  redactEvent,
  redactHeaders,
  redactString,
  redactValue
} from "./redact.js";
import { TRACEDOCK_PROTOCOL_VERSION, validateEvent, type ErrorEvent } from "./schema.js";

describe("redaction engine", () => {
  it("redacts nested sensitive keys while preserving harmless metadata", () => {
    const input = {
      user: {
        role: "admin",
        password: "super-secret-password",
        stripeApiKey: "abc"
      },
      ok: true,
      nestedCount: 3
    };

    expect(redactValue(input)).toEqual({
      user: {
        role: "admin",
        password: REDACTED,
        stripeApiKey: REDACTED
      },
      ok: true,
      nestedCount: 3
    });
  });

  it("scrubs bearer tokens, JWTs, API keys, emails, query secrets, and Luhn cards", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(redactString("Auth: Bearer my_secret_token_value")).toBe(`Auth: Bearer ${REDACTED}`);
    expect(redactString(`token=${jwt}`)).toBe(`token=${REDACTED}`);
    expect(redactString("key td_srv_1234567890abcdef")).toBe(`key ${REDACTED}`);
    expect(redactString("mail alice@example.com failed")).toBe(`mail ${REDACTED} failed`);
    expect(redactString("/login?token=abc&page=2")).toBe(`/login?token=${REDACTED}&page=2`);
    // Standard test Visa card passes Luhn -> redacted
    expect(redactString("card 4111 1111 1111 1111")).toBe(`card ${REDACTED}`);
    // Non-Luhn 16-digit ID should stay readable
    expect(redactString("order 4111 1111 1111 1112")).toBe("order 4111 1111 1111 1112");
  });

  it("handles circular references, depth caps, array caps, and string truncation safely", () => {
    const circular: Record<string, unknown> = { label: "root" };
    circular.self = circular;
    expect(redactValue(circular)).toEqual({ label: "root", self: "[Circular]" });

    const deep = { a: { b: { c: { d: "leaf" } } } };
    expect(redactValue(deep, { maxDepth: 2 })).toEqual({ a: { b: "[MaxDepth]" } });

    const truncated = redactString("a".repeat(2000), { maxStringLength: 1024 });
    expect(truncated.length).toBeLessThanOrEqual(1024);
    expect(truncated.endsWith("...[truncated]")).toBe(true);
  });

  it("redacts HTTP headers case-insensitively", () => {
    const out = redactHeaders({
      Authorization: "Bearer xyz",
      Cookie: "sid=123",
      "Content-Type": "application/json"
    });
    expect(out).toEqual({
      authorization: REDACTED,
      cookie: REDACTED,
      "content-type": "application/json"
    });
  });

  it("redacts full events while preserving correlation IDs and schema validity", () => {
    const event: ErrorEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: "0123456789abcdef0123456789abcdef",
      type: "error",
      ts: Date.now(),
      service: "web",
      session_id: "sess_keep_me",
      trace_id: "0123456789abcdef0123456789abcdef",
      error_name: "Error",
      message: "Failed for bob@acme.io with sk_live_1234567890abcdef",
      url: "https://app.example.com/reset?token=secret123",
      fingerprint: "1122334455667788",
      source: "server",
      handled: false,
      attributes: {
        password: "nope",
        huge: "z".repeat(2000)
      }
    };

    const sanitized = redactEvent(event);
    expect(sanitized.session_id).toBe("sess_keep_me");
    expect(sanitized.message).toBe(`Failed for ${REDACTED} with ${REDACTED}`);
    expect(sanitized.url).toBe(`https://app.example.com/reset?token=${REDACTED}`);
    expect(sanitized.attributes?.password).toBe(REDACTED);
    expect(validateEvent(sanitized).ok).toBe(true);
  });
});
