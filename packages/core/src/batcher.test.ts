import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBatcher } from "./batcher.js";
import { TRACEDOCK_PROTOCOL_VERSION, type CustomEvent } from "./schema.js";

function evt(n: number): CustomEvent {
  return {
    v: TRACEDOCK_PROTOCOL_VERSION,
    event_id: n.toString(16).padStart(32, "0"),
    type: "custom",
    ts: Date.now(),
    service: "test",
    name: `e_${n}`
  };
}

describe("EventBatcher", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("flushes immediately when maxBatchSize is reached", async () => {
    const sent: number[] = [];
    const batcher = new EventBatcher(
      async (events) => {
        sent.push(events.length);
        return true;
      },
      { maxBatchSize: 2, flushIntervalMs: 10_000 }
    );

    batcher.enqueue(evt(1));
    batcher.enqueue(evt(2));
    await batcher.flush();

    expect(sent).toEqual([2]);
    expect(batcher.getStats()).toMatchObject({ enqueued: 2, flushed: 2, dropped: 0, queued: 0 });
  });

  it("drops oldest events when queue exceeds maxQueueSize", async () => {
    const receivedNames: string[] = [];
    const dropped: Array<{ count: number; reason: string }> = [];

    const batcher = new EventBatcher(
      async (events) => {
        receivedNames.push(...events.map((e) => (e as CustomEvent).name));
        return true;
      },
      {
        maxQueueSize: 3,
        maxBatchSize: 10,
        flushIntervalMs: 10_000,
        onDrop: (count, reason) => dropped.push({ count, reason })
      }
    );

    batcher.enqueue(evt(1));
    batcher.enqueue(evt(2));
    batcher.enqueue(evt(3));
    batcher.enqueue(evt(4));

    await batcher.flush();
    expect(receivedNames).toEqual(["e_2", "e_3", "e_4"]);
    expect(dropped).toEqual([{ count: 1, reason: "queue_full" }]);
  });

  it("isolates throwing or rejecting senders and counts failed batches", async () => {
    const batcher = new EventBatcher(
      () => {
        throw new Error("sync transport crash");
      },
      { maxBatchSize: 5, flushIntervalMs: 10_000 }
    );

    batcher.enqueue(evt(1));
    await expect(batcher.flush()).resolves.toBeUndefined();
    expect(batcher.getStats()).toMatchObject({ failedBatches: 1, dropped: 1, flushed: 0 });
  });

  it("flushes on interval timer and ignores enqueues after shutdown", async () => {
    vi.useFakeTimers();
    const sent: number[] = [];
    const batcher = new EventBatcher(
      async (events) => {
        sent.push(events.length);
        return true;
      },
      { maxBatchSize: 10, flushIntervalMs: 100 }
    );

    batcher.enqueue(evt(1));
    await vi.advanceTimersByTimeAsync(120);
    expect(sent).toEqual([1]);

    await batcher.shutdown();
    batcher.enqueue(evt(2));
    await batcher.flush();
    expect(sent).toEqual([1]);
  });
});
