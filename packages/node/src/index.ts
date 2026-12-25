/**
 * @tracedock/node — Node.js runtime adapter.
 *
 * Provides `AsyncLocalStorage` context propagation so every DB query and
 * nested helper span inherits the incoming request's `trace_id` automatically.
 *
 * Full implementation lands in Phase 5.
 */
export { TRACEDOCK_PROTOCOL_VERSION } from "@tracedock/core";
export const TRACEDOCK_NODE_VERSION = "0.1.0";
