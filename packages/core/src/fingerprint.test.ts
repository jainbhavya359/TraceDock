import { describe, expect, it } from "vitest";
import {
  computeErrorFingerprint,
  extractTopFrames,
  normalizeErrorMessage
} from "./fingerprint.js";

describe("error fingerprinting", () => {
  it("normalizes dynamic IDs, UUIDs, ObjectIds, emails, IPs, URLs, and numbers", () => {
    const a = normalizeErrorMessage(
      "Invoice 48219 for user 507f1f77bcf86cd799439011 (alice@a.com) timed out calling https://api.stripe.com/v1/charges from 10.0.0.4"
    );
    const b = normalizeErrorMessage(
      "Invoice 99102 for user 65a1b2c3d4e5f60718293a4b (bob@b.org) timed out calling https://api.stripe.com/v2/refunds from 192.168.1.9"
    );
    expect(a).toBe(b);
  });

  it("ignores library frames when app frames are present", () => {
    const stack = [
      "Error: boom",
      "    at internalFn (node:internal/process/task_queues:95:5)",
      "    at node_modules/mongoose/lib/query.js:400:12",
      "    at createInvoice (/Users/dev/app/src/services/invoice.ts:44:11)",
      "    at POST (/Users/dev/app/src/app/api/invoices/route.ts:18:5)"
    ].join("\n");

    const frames = extractTopFrames(stack, 2);
    expect(frames).toEqual([
      "createinvoice@src/services/invoice.ts",
      "post@api/invoices/route.ts"
    ]);
  });

  it("produces identical fingerprints across machines, OS paths, and line shifts", () => {
    const fpMac = computeErrorFingerprint({
      errorName: "MongoError",
      message: "Duplicate key 550e8400-e29b-41d4-a716-446655440000",
      stack: "MongoError: dup\n    at saveOrder (/Users/alice/repo/src/lib/orders.ts:12:5)"
    });
    const fpWin = computeErrorFingerprint({
      errorName: "MongoError",
      message: "Duplicate key 11111111-2222-3333-4444-555555555555",
      stack: "MongoError: dup\n    at saveOrder (D:\\prod\\repo\\src\\lib\\orders.ts:98:20)"
    });

    expect(fpMac).toBe(fpWin);
    expect(fpMac).toMatch(/^[0-9a-f]{16}$/);
  });

  it("separates distinct error types or root functions", () => {
    const fpA = computeErrorFingerprint({
      errorName: "TypeError",
      message: "Cannot read property id",
      stack: "TypeError: x\n    at fnA (/app/src/a.ts:10:2)"
    });
    const fpB = computeErrorFingerprint({
      errorName: "ReferenceError",
      message: "Cannot read property id",
      stack: "ReferenceError: x\n    at fnA (/app/src/a.ts:10:2)"
    });
    expect(fpA).not.toBe(fpB);
  });
});
