import { afterEach, describe, expect, it, vi } from "vitest";
import { validateBatch } from "@tracedock-dev/core";
import { initTraceDock } from "./index.js";

describe("@tracedock-dev/browser", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("emits schema-valid batches and propagates trace/session headers on fetch", async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 202 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = initTraceDock({
      endpoint: "https://obs.local/api/v1/ingest",
      apiKey: "td_pub_demo",
      service: "web-ui",
      autoTrack: false
    });

    client.capturePageView("/pricing");
    client.track("cta_click", 1, { plan: "pro" });
    client.captureError(new TypeError("Cannot read id 12345"), true);
    client.flush();

    expect(requests).toHaveLength(1);
    const sent = requests[0]!;
    expect((sent.init?.headers as Record<string, string>)["x-tracedock-key"]).toBe("td_pub_demo");

    // Cross-package contract check: @tracedock-dev/core validator must accept every browser event!
    const batch = JSON.parse(String(sent.init?.body));
    const result = validateBatch(batch);
    expect(result.ok).toBe(true);

    await client.fetch("https://app.local/api/orders");
    const appCall = requests[1]!;
    const appHeaders = new Headers(appCall.init?.headers);
    expect(appHeaders.get("traceparent")).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(appHeaders.get("x-session-id")).toBe(client.getSessionId());
    expect(appHeaders.get("x-visitor-id")).toBe(client.getVisitorId());

    client.destroy();
  });
});
