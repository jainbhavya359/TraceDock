/**
 * @tracedock/nextjs — Next.js App Router adapter.
 *
 * Solves serverless telemetry loss via Next.js `after()` flushing and links
 * Mongoose / outbound `fetch` spans directly to the active request `trace_id`.
 *
 * Full implementation lands in Phase 5.
 */
export { TRACEDOCK_PROTOCOL_VERSION } from "@tracedock/core";
export const TRACEDOCK_NEXTJS_VERSION = "0.1.0";
