/**
 * @tracedock-dev/node — Server telemetry client & global singleton.
 *
 * Connects `@tracedock-dev/core` pieces (sampling -> redaction -> batching -> safe
 * HTTP transport) and enriches every event automatically with active
 * `AsyncLocalStorage` correlation IDs.
 */
import {
  EventBatcher,
  HttpTransport,
  TRACEDOCK_PROTOCOL_VERSION,
  computeErrorFingerprint,
  generateEventId,
  redactEvent,
  shouldSampleEvent,
  type BatchSender,
  type BatcherOptions,
  type ErrorEvent,
  type RedactionOptions,
  type SamplerConfig,
  type TelemetryAttributes,
  type TelemetryEvent,
  type TransportDiagnostics
} from "@tracedock-dev/core";
import { getActiveTrace } from "./context.js";
import { installAutoHttpTracing, type AutoHttpTracingOptions } from "./auto-http.js";

export const TRACEDOCK_NODE_VERSION = "0.1.0";

export interface NodeTelemetryOptions {
  service?: string | undefined;
  endpoint?: string | undefined;
  apiKey?: string | undefined;
  /** Short alias for `apiKey` (accepts a per-project `td_prj_...` key). */
  key?: string | undefined;
  env?: string | undefined;
  release?: string | undefined;
  enabled?: boolean | undefined;
  sampling?: SamplerConfig | undefined;
  redaction?: RedactionOptions | undefined;
  batcher?: BatcherOptions | undefined;
  /** Custom sender override (useful for unit tests, local inspection, or custom sinks). */
  sender?: BatchSender | undefined;
  timeoutMs?: number | undefined;
  maxRetries?: number | undefined;
  onError?: ((error: unknown) => void) | undefined;
}

export const DEFAULT_TRACEDOCK_ENDPOINT = "http://localhost:3001/api/v1/ingest";

function resolveDefaultService(service?: string): string {
  if (service && service.trim()) return service.trim();
  if (typeof process !== "undefined") {
    return (
      process.env.TRACEDOCK_SERVICE ||
      process.env.VERCEL_PROJECT_NAME ||
      process.env.npm_package_name ||
      "node-app"
    );
  }
  return "node-app";
}

export class NodeTelemetryClient {
  readonly service: string;
  readonly env: string | undefined;
  readonly release: string | undefined;
  private readonly enabled: boolean;
  private readonly sampling: SamplerConfig;
  private readonly redaction: RedactionOptions;
  private readonly batcher: EventBatcher | null;
  private readonly transport: HttpTransport | null;

  constructor(options: NodeTelemetryOptions) {
    this.service = resolveDefaultService(options.service);
    this.env = options.env ?? process.env.NODE_ENV;
    this.release = options.release;
    this.sampling = options.sampling ?? {};
    this.redaction = options.redaction ?? {};

    const resolvedKey = options.key ?? options.apiKey;
    const resolvedEndpoint =
      options.endpoint ?? (resolvedKey ? DEFAULT_TRACEDOCK_ENDPOINT : undefined);
    const hasSink = Boolean(options.sender || resolvedEndpoint);
    this.enabled = (options.enabled ?? hasSink) && hasSink;

    if (!this.enabled) {
      this.transport = null;
      this.batcher = null;
      return;
    }

    if (options.sender) {
      this.transport = null;
      this.batcher = new EventBatcher(options.sender, options.batcher);
    } else {
      const transport = new HttpTransport({
        endpoint: resolvedEndpoint!,
        ...(resolvedKey ? { apiKey: resolvedKey } : {}),
        sdk: `@tracedock-dev/node@${TRACEDOCK_NODE_VERSION}`,
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
        ...(options.onError ? { onError: (err) => options.onError?.(err) } : {})
      });
      this.transport = transport;
      this.batcher = new EventBatcher((events) => transport.send(events), options.batcher);
    }
  }

  /**
   * Enriches, samples, redacts, and enqueues an event. Never throws.
   */
  record(event: TelemetryEvent): void {
    if (!this.enabled || !this.batcher) return;
    try {
      const active = getActiveTrace();
      const enriched: TelemetryEvent = { ...event };
      enriched.service = event.service || this.service;
      const env = event.env ?? this.env;
      if (env) enriched.env = env;
      const release = event.release ?? this.release;
      if (release) enriched.release = release;
      const traceId = event.trace_id ?? active?.traceId;
      if (traceId) enriched.trace_id = traceId;
      const parentSpanId = event.parent_span_id ?? active?.parentSpanId;
      if (parentSpanId) enriched.parent_span_id = parentSpanId;
      const sessionId = event.session_id ?? active?.sessionId;
      if (sessionId) enriched.session_id = sessionId;
      const visitorId = event.visitor_id ?? active?.visitorId;
      if (visitorId) enriched.visitor_id = visitorId;
      const userId = event.user_id ?? active?.userId;
      if (userId) enriched.user_id = userId;

      if (!shouldSampleEvent(enriched, this.sampling)) return;

      const sanitized = redactEvent(enriched, this.redaction);
      this.batcher.enqueue(sanitized);
    } catch {
      // Zero host-app impact guarantee.
    }
  }

  /**
   * Captures a server error with deterministic fingerprinting and active trace correlation.
   */
  captureError(
    error: unknown,
    context: {
      route?: string | undefined;
      httpStatus?: number | undefined;
      handled?: boolean | undefined;
      attributes?: TelemetryAttributes | undefined;
    } = {}
  ): string {
    const err = error instanceof Error ? error : new Error(String(error));
    const fingerprint = computeErrorFingerprint({
      errorName: err.name || "Error",
      message: err.message,
      stack: err.stack,
      route: context.route
    });

    const active = getActiveTrace();
    const event: ErrorEvent = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: generateEventId(),
      type: "error",
      ts: Date.now(),
      service: this.service,
      error_name: err.name || "Error",
      message: err.message,
      fingerprint,
      source: "server",
      handled: context.handled ?? false,
      ...(err.stack ? { stack: err.stack } : {}),
      ...(active?.traceId ? { trace_id: active.traceId } : {}),
      ...(active?.spanId ? { span_id: active.spanId } : {}),
      ...(active?.parentSpanId ? { parent_span_id: active.parentSpanId } : {}),
      ...(active?.sessionId ? { session_id: active.sessionId } : {}),
      ...(active?.visitorId ? { visitor_id: active.visitorId } : {}),
      ...(active?.userId ? { user_id: active.userId } : {}),
      ...(context.route ? { route: context.route } : {}),
      ...(context.httpStatus !== undefined ? { http_status: context.httpStatus } : {}),
      ...(context.attributes ? { attributes: context.attributes } : {})
    };

    this.record(event);
    return fingerprint;
  }

  async flush(): Promise<void> {
    if (!this.batcher) return;
    await this.batcher.flush();
  }

  async shutdown(): Promise<void> {
    if (!this.batcher) return;
    await this.batcher.shutdown();
  }

  getDiagnostics(): {
    enabled: boolean;
    batcher: ReturnType<EventBatcher["getStats"]> | null;
    transport: TransportDiagnostics | null;
  } {
    return {
      enabled: this.enabled,
      batcher: this.batcher?.getStats() ?? null,
      transport: this.transport?.getDiagnostics() ?? null
    };
  }
}

const CLIENT_KEY = Symbol.for("tracedock.node.client");
const SHUTDOWN_KEY = Symbol.for("tracedock.node.shutdownInstalled");

interface TraceDockNodeGlobals {
  [CLIENT_KEY]?: NodeTelemetryClient | null;
  [SHUTDOWN_KEY]?: boolean;
}

const g = globalThis as unknown as TraceDockNodeGlobals;

export function initNodeTelemetry(options: NodeTelemetryOptions): NodeTelemetryClient {
  const client = new NodeTelemetryClient(options);
  g[CLIENT_KEY] = client;
  return client;
}

export function getNodeTelemetry(): NodeTelemetryClient {
  if (!g[CLIENT_KEY]) {
    // Silent no-op default keeps libraries safe even before initialization.
    g[CLIENT_KEY] = new NodeTelemetryClient({ service: "unknown", enabled: false });
  }
  return g[CLIENT_KEY];
}

export function resetNodeTelemetry(): void {
  g[CLIENT_KEY] = null;
}

export function captureError(
  error: unknown,
  context?: Parameters<NodeTelemetryClient["captureError"]>[1]
): string {
  return getNodeTelemetry().captureError(error, context);
}

export async function flushTelemetry(): Promise<void> {
  await getNodeTelemetry().flush();
}

export async function shutdownTelemetry(): Promise<void> {
  await getNodeTelemetry().shutdown();
}

/**
 * Registers idempotent `SIGTERM` / `SIGINT` listeners so buffered telemetry
 * flushes cleanly during rolling deploys or container restarts.
 */
export function installShutdownHooks(): void {
  if (g[SHUTDOWN_KEY]) return;
  g[SHUTDOWN_KEY] = true;

  const drain = () => {
    void shutdownTelemetry();
  };
  process.once("SIGTERM", drain);
  process.once("SIGINT", drain);
}

/**
 * 2-line setup helper for Node/Express servers. Initializes telemetry with
 * sensible defaults, installs shutdown hooks, enables zero-wrapper HTTP
 * auto-tracing by default (`autoTrace: false` to opt out), and emits a
 * lightweight `tracedock.connected` heartbeat so the dashboard verifies
 * connection right away.
 */
export function connectTraceDock(
  options: NodeTelemetryOptions & {
    sendPing?: boolean | undefined;
    autoTrace?: boolean | AutoHttpTracingOptions | undefined;
  }
): NodeTelemetryClient {
  const client = initNodeTelemetry(options);
  installShutdownHooks();
  if (options.autoTrace !== false) {
    installAutoHttpTracing(typeof options.autoTrace === "object" ? options.autoTrace : {});
  }
  if (options.sendPing !== false) {
    client.record({
      v: TRACEDOCK_PROTOCOL_VERSION,
      event_id: generateEventId(),
      type: "custom",
      name: "tracedock.connected",
      ts: Date.now(),
      service: client.service,
      attributes: { runtime: "node" }
    });
    void client.flush();
  }
  return client;
}
