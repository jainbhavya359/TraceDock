/**
 * Phase 2 workspace smoke test.
 *
 * Lives in `apps/demo` (top of the dependency graph) so `@tracedock-dev/core`
 * never develops an upward dependency on higher-level SDK packages.
 * Verifies Vitest resolves all workspace aliases directly to `src/index.ts`.
 */
import { describe, expect, it } from "vitest";
import { TRACEDOCK_CORE_VERSION, TRACEDOCK_PROTOCOL_VERSION } from "@tracedock-dev/core";
import { TRACEDOCK_NODE_VERSION } from "@tracedock-dev/node";
import { TRACEDOCK_NEXTJS_VERSION } from "@tracedock-dev/nextjs";
import { TRACEDOCK_BROWSER_VERSION } from "@tracedock-dev/browser";

describe("workspace baseline", () => {
  it("resolves all TraceDock SDK packages cleanly", () => {
    expect(TRACEDOCK_PROTOCOL_VERSION).toBe(1);
    expect(TRACEDOCK_CORE_VERSION).toBe("0.1.0");
    expect(TRACEDOCK_NODE_VERSION).toBe("0.1.0");
    expect(TRACEDOCK_NEXTJS_VERSION).toBe("0.1.0");
    expect(TRACEDOCK_BROWSER_VERSION).toBe("0.1.0");
  });
});
