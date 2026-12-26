/**
 * @tracedock-dev/core — Non-blocking HTTP transport with retry & circuit breaker.
 *
 * Why a circuit breaker belongs in a telemetry SDK:
 * When the ingestion backend is down, blindly retrying every batch wastes
 * sockets, CPU, and serverless execution time. Opening the circuit after
 * consecutive failures lets the host app run at full speed and probes recovery
 * once per cooldown window.
 *
 * Why we do NOT retry 4xx (except 429):
 * A `400` (schema error), `401`/`403` (bad API key), or `413` (payload too large)
 * will fail identically on retry. Retrying them only amplifies bad traffic.
 */
import { TRACEDOCK_PROTOCOL_VERSION, type IngestBatch, type TelemetryEvent } from "./schema";

export type CircuitState = "closed" | "open" | "half-open";

export interface HttpTransportOptions {
  endpoint: string;
  apiKey?: string;
  sdk: string;
  /** Per-attempt timeout in ms. Default: 2000. */
  timeoutMs?: number;
  /** Max retries for transient failures (network, 429, 5xx). Default: 2. */
  maxRetries?: number;
  /** Base exponential backoff delay in ms. Default: 200. */
  retryBaseDelayMs?: number;
  /** Consecutive failed sends before opening circuit breaker. Default: 3. */
  failureThreshold?: number;
  /** Cooldown period in ms before half-open recovery probe. Default: 30_000. */
  cooldownMs?: number;
  /** Optional custom fetch implementation (useful in tests or older runtimes). */
  fetchImpl?: typeof fetch;
  /** Optional diagnostic callback (always wrapped in try/catch). */
  onError?: (error: unknown, context: { status?: number; attempt: number; circuit: CircuitState }) => void;
}

export interface TransportDiagnostics {
  state: CircuitState;
  consecutiveFailures: number;
  sentBatches: number;
  droppedBatches: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms) as ReturnType<typeof setTimeout> & {
      unref?: () => void;
    };
    if (typeof timer.unref === "function") timer.unref();
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export class HttpTransport {
  private readonly endpoint: string;
  private readonly apiKey: string | undefined;
  private readonly sdk: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onError: HttpTransportOptions["onError"];

  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private openedAt = 0;
  private sentBatches = 0;
  private droppedBatches = 0;

  constructor(options: HttpTransportOptions) {
    this.endpoint = options.endpoint;
    this.apiKey = options.apiKey;
    this.sdk = options.sdk;
    this.timeoutMs = Math.max(100, options.timeoutMs ?? 2000);
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.retryBaseDelayMs = Math.max(10, options.retryBaseDelayMs ?? 200);
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 3);
    this.cooldownMs = Math.max(100, options.cooldownMs ?? 30_000);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.onError = options.onError;
  }

  /**
   * Sends a batch of events. Always resolves to a boolean (`true` = accepted,
   * `false` = dropped/failed) and never throws.
   */
  async send(events: TelemetryEvent[]): Promise<boolean> {
    if (events.length === 0) return true;

    if (!this.canAttempt()) {
      this.droppedBatches += 1;
      return false;
    }

    const payload: IngestBatch = {
      v: TRACEDOCK_PROTOCOL_VERSION,
      sent_at: Date.now(),
      sdk: this.sdk,
      events
    };

    let body: string;
    try {
      body = JSON.stringify(payload);
    } catch (err) {
      this.droppedBatches += 1;
      this.notifyError(err, 0);
      return false;
    }

    const headers: Record<string, string> = {
      "content-type": "application/json"
    };
    if (this.apiKey) {
      headers["x-tracedock-key"] = this.apiKey;
    }

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs) as ReturnType<
        typeof setTimeout
      > & { unref?: () => void };
      if (typeof timeoutHandle.unref === "function") timeoutHandle.unref();

      try {
        const res = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers,
          body,
          signal: controller.signal
        });

        clearTimeout(timeoutHandle);

        if (res.ok) {
          this.recordSuccess();
          this.sentBatches += 1;
          return true;
        }

        this.notifyError(new Error(`TraceDock ingest returned HTTP ${res.status}`), attempt, res.status);

        // Non-retryable 4xx (bad key, schema mismatch, payload too large): stop immediately.
        if (!isRetryableStatus(res.status)) {
          this.droppedBatches += 1;
          return false;
        }
      } catch (err) {
        clearTimeout(timeoutHandle);
        this.notifyError(err, attempt);
      }

      if (attempt < this.maxRetries) {
        const jitter = Math.floor(Math.random() * 50);
        await sleep(this.retryBaseDelayMs * 2 ** attempt + jitter);
      }
    }

    this.recordFailure();
    this.droppedBatches += 1;
    return false;
  }

  getDiagnostics(): TransportDiagnostics {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      sentBatches: this.sentBatches,
      droppedBatches: this.droppedBatches
    };
  }

  private canAttempt(): boolean {
    if (this.state === "closed") return true;
    if (this.state === "open" && Date.now() - this.openedAt >= this.cooldownMs) {
      this.state = "half-open";
      return true;
    }
    // Wait out cooldown while open; allow the single probe in half-open.
    return this.state === "half-open";
  }

  private recordSuccess(): void {
    this.state = "closed";
    this.consecutiveFailures = 0;
  }

  private recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.state === "half-open" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openedAt = Date.now();
    }
  }

  private notifyError(error: unknown, attempt: number, status?: number): void {
    if (!this.onError) return;
    try {
      const ctx: { status?: number; attempt: number; circuit: CircuitState } = {
        attempt,
        circuit: this.state
      };
      if (status !== undefined) ctx.status = status;
      this.onError(error, ctx);
    } catch {
      // Never leak diagnostic callback errors.
    }
  }
}
