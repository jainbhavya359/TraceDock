/**
 * @tracedock-dev/core — Framework-agnostic telemetry engine.
 *
 * Architecture rule:
 * Zero runtime dependencies and zero `node:*` or DOM-only imports so the exact
 * same schema, redaction, fingerprinting, sampling, batching, and transport
 * modules run unmodified in Node 22, Edge runtimes, and browsers.
 */
export const TRACEDOCK_CORE_VERSION = "0.1.0";

export * from "./ids";
export * from "./schema";
export * from "./redact";
export * from "./fingerprint";
export * from "./sampler";
export * from "./batcher";
export * from "./transport";
