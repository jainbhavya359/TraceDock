import { describe, expect, it, vi } from "vitest";
import { HttpTransport } from "./transport.js";
import { TRACEDOCK_PROTOCOL_VERSION, type CustomEvent } from "./schema.js";

const sampleEvent: CustomEvent = {
  v: TRACEDOCK_PROTOCOL_VERSION,
  event_id: "0123456789abcdef0123456789abcdef",
  type: "custom",
  ts: Date.now(),
  service: "test",
  name: "ping"
};

describe("HttpTransport", () => {
  it("sends valid IngestBatch with x-tracedock-key header", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    const transport = new HttpTransport({
      endpoint: "http://localhost:3000/api/v1/ingest",
      apiKey: "td_srv_test",
      sdk: "@tracedock/node@0.1.0",
      fetchImpl
    });

    const ok = await transport.send([sampleEvent]);
    expect(ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)["x-tracedock-key"]).toBe("td_srv_test");
    const body = JSON.parse(String(init?.body));
    expect(body.v).toBe(TRACEDOCK_PROTOCOL_VERSION);
    expect(body.events).toHaveLength(1);
  });

  it("retries transient 503 responses and succeeds on recovery", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const transport = new HttpTransport({
      endpoint: "http://localhost/ingest",
      sdk: "test",
      maxRetries: 2,
      retryBaseDelayMs: 10,
      fetchImpl
    });

    expect(await transport.send([sampleEvent])).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-retryable 401/400/413 errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    const transport = new HttpTransport({
      endpoint: "http://localhost/ingest",
      sdk: "test",
      maxRetries: 3,
      fetchImpl
    });

    expect(await transport.send([sampleEvent])).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("opens circuit breaker after threshold failures and recovers after cooldown", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("down 1"))
      .mockRejectedValueOnce(new Error("down 2"))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const transport = new HttpTransport({
      endpoint: "http://localhost/ingest",
      sdk: "test",
      maxRetries: 0,
      failureThreshold: 2,
      cooldownMs: 120,
      fetchImpl
    });

    expect(await transport.send([sampleEvent])).toBe(false);
    expect(await transport.send([sampleEvent])).toBe(false);
    expect(transport.getDiagnostics().state).toBe("open");

    // While open, no outbound calls are made.
    expect(await transport.send([sampleEvent])).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // After cooldown expires, half-open probe succeeds and closes the circuit.
    await new Promise((r) => setTimeout(r, 150));
    expect(await transport.send([sampleEvent])).toBe(true);
    expect(transport.getDiagnostics().state).toBe("closed");
  });
});
