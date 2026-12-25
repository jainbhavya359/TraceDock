/**
 * @tracedock/core — Framework-agnostic telemetry engine.
 *
 * Architecture rule:
 * Nothing in this package may import `node:*` built-ins or browser-only globals
 * (`window`, `document`), so the exact same schema, redaction, fingerprinting,
 * and batching logic runs in Node, Edge runtimes, and browsers.
 *
 * Full implementation lands in Phase 3.
 */
export const TRACEDOCK_CORE_VERSION = "0.1.0";
export const TRACEDOCK_PROTOCOL_VERSION = 1 as const;
