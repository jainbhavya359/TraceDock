/**
 * @tracedock-dev/browser — Reliable beacon / keepalive transport.
 *
 * Uses `fetch(..., { keepalive: true })` so custom `x-tracedock-key` headers
 * work during both normal flushes and page unloads, falling back to
 * `navigator.sendBeacon` when `fetch` is unavailable or fails.
 */

export function sendPayload(endpoint: string, apiKey: string | undefined, payload: string, unload: boolean): void {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (apiKey) headers["x-tracedock-key"] = apiKey;

  if (typeof fetch === "function") {
    try {
      void fetch(endpoint, {
        method: "POST",
        headers,
        body: payload,
        keepalive: true,
        mode: "cors"
      }).catch(() => {
        if (unload) tryBeacon(endpoint, payload);
      });
      return;
    } catch {
      // Fall back to sendBeacon below.
    }
  }

  tryBeacon(endpoint, payload);
}

function tryBeacon(endpoint: string, payload: string): void {
  if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;
  try {
    const blob = new Blob([payload], { type: "application/json" });
    navigator.sendBeacon(endpoint, blob);
  } catch {
    // Zero host-app impact.
  }
}
