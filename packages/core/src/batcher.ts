/**
 * @tracedock-dev/core — Bounded async batching queue.
 *
 * Why batch & bound the queue:
 * 1. Sending 1 HTTP request per DB span multiplies outbound latency and sockets.
 *    Batching reduces overhead by 10x–50x.
 * 2. If the ingestion endpoint slows down or goes offline, an unbounded array
 *    would OOM the host application. A hard `maxQueueSize` with `drop-oldest`
 *    eviction guarantees bounded memory under every failure mode.
 * 3. Timers are `.unref?.()`-ed in Node so background telemetry never prevents
 *    short-lived CLI scripts or serverless workers from exiting.
 */
import type { TelemetryEvent } from "./schema";

export type BatchSender = (events: TelemetryEvent[]) => Promise<boolean>;

export interface BatcherOptions {
  /** Maximum events held in memory before oldest events are dropped. Default: 1000. */
  maxQueueSize?: number;
  /** Number of events that triggers an immediate flush. Default: 25. */
  maxBatchSize?: number;
  /** Max time (ms) an event waits before periodic flush. Default: 5000. */
  flushIntervalMs?: number;
  /** Optional hook called inside try/catch when events are dropped or errors occur. */
  onDrop?: (droppedCount: number, reason: "queue_full" | "send_failed") => void;
}

export interface BatcherStats {
  enqueued: number;
  flushed: number;
  dropped: number;
  failedBatches: number;
  queued: number;
}

type UnreffableTimer = ReturnType<typeof setTimeout> & { unref?: () => void };

export class EventBatcher {
  private readonly queue: TelemetryEvent[] = [];
  private readonly sender: BatchSender;
  private readonly maxQueueSize: number;
  private readonly maxBatchSize: number;
  private readonly flushIntervalMs: number;
  private readonly onDrop: BatcherOptions["onDrop"];

  private timer: UnreffableTimer | null = null;
  private inflightFlush: Promise<void> | null = null;
  private closed = false;

  private enqueued = 0;
  private flushed = 0;
  private dropped = 0;
  private failedBatches = 0;

  constructor(sender: BatchSender, options: BatcherOptions = {}) {
    this.sender = sender;
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? 1000);
    this.maxBatchSize = Math.max(1, options.maxBatchSize ?? 25);
    this.flushIntervalMs = Math.max(50, options.flushIntervalMs ?? 5000);
    this.onDrop = options.onDrop;
  }

  /**
   * Enqueues one event synchronously. Never throws.
   */
  enqueue(event: TelemetryEvent): void {
    if (this.closed) return;

    if (this.queue.length >= this.maxQueueSize) {
      // Drop-oldest preserves fresher telemetry during sustained outages.
      this.queue.shift();
      this.dropped += 1;
      this.notifyDrop(1, "queue_full");
    }

    this.queue.push(event);
    this.enqueued += 1;

    if (this.queue.length >= this.maxBatchSize) {
      void this.flush();
    } else {
      this.scheduleTimer();
    }
  }

  /**
   * Drains all queued events in bounded batches. Safe to call concurrently —
   * overlapping callers share the active drain cycle.
   */
  async flush(): Promise<void> {
    this.clearTimer();

    if (this.inflightFlush) {
      await this.inflightFlush;
      // Pick up any events enqueued while the previous flush was in flight.
      if (this.queue.length > 0) {
        return this.flush();
      }
      return;
    }

    if (this.queue.length === 0) return;

    this.inflightFlush = this.drainQueue().finally(() => {
      this.inflightFlush = null;
    });

    await this.inflightFlush;
  }

  /**
   * Stops accepting new events, clears timers, and performs a final best-effort flush.
   */
  async shutdown(): Promise<void> {
    this.closed = true;
    this.clearTimer();
    await this.flush();
  }

  getStats(): BatcherStats {
    return {
      enqueued: this.enqueued,
      flushed: this.flushed,
      dropped: this.dropped,
      failedBatches: this.failedBatches,
      queued: this.queue.length
    };
  }

  private async drainQueue(): Promise<void> {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.maxBatchSize);
      try {
        const ok = await this.sender(batch);
        if (ok) {
          this.flushed += batch.length;
        } else {
          this.failedBatches += 1;
          this.dropped += batch.length;
          this.notifyDrop(batch.length, "send_failed");
        }
      } catch {
        // Hard isolation: transport bugs must never escape into host apps.
        this.failedBatches += 1;
        this.dropped += batch.length;
        this.notifyDrop(batch.length, "send_failed");
      }
    }
  }

  private scheduleTimer(): void {
    if (this.timer || this.closed) return;
    const handle = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushIntervalMs) as UnreffableTimer;
    // Allow Node processes / serverless workers to exit without waiting on flush timers.
    if (typeof handle.unref === "function") {
      handle.unref();
    }
    this.timer = handle;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private notifyDrop(count: number, reason: "queue_full" | "send_failed"): void {
    if (!this.onDrop) return;
    try {
      this.onDrop(count, reason);
    } catch {
      // Never allow user-provided callbacks to break host apps.
    }
  }
}
