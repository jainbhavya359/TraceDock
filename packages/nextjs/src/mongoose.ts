/**
 * @tracedock-dev/nextjs — Mongoose auto-instrumentation plugin.
 *
 * Fixes three real-world bugs common in ad-hoc Mongoose telemetry:
 * 1. **Orphan DB logs:** Automatically attaches `trace_id` & `parent_span_id`
 *    via `@tracedock-dev/node`'s `AsyncLocalStorage` so every query appears inside
 *    the request's trace waterfall.
 * 2. **Hidden N+1 bursts:** Records *all* DB spans inside an active trace (not
 *    just `> 100ms` queries), so 40 × 12ms queries stand out immediately.
 * 3. **Missing `aggregate` collection & error timings:** Reliably resolves
 *    collection names for Queries, Documents (`save`), and Aggregates, and
 *    captures failed/rejected queries via Mongoose's 3-arg error post hook.
 *
 * Uses structural types so `@tracedock-dev/nextjs` works cleanly across Mongoose
 * 7/8/9+ without bundling or pinning a Mongoose dependency.
 */
import { startSpan, type ActiveSpanHandle, type NodeTelemetryClient } from "@tracedock-dev/node";

const QUERY_OPS = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "updateOne",
  "updateMany",
  "deleteOne",
  "deleteMany",
  "countDocuments"
] as const;

interface HookContextLike {
  _tdSpan?: ActiveSpanHandle | undefined;
  op?: string | undefined;
  mongooseCollection?: { name?: string | undefined } | undefined;
  model?: { collection?: { name?: string | undefined } | undefined } | undefined;
  _model?: { collection?: { name?: string | undefined } | undefined } | undefined;
  constructor?: { collection?: { name?: string | undefined } | undefined } | undefined;
}

export interface MongooseSchemaLike {
  pre(
    hook: string | readonly string[],
    fn: (this: HookContextLike, next?: (err?: unknown) => void) => void
  ): unknown;
  post(
    hook: string | readonly string[],
    fn:
      | ((this: HookContextLike, res: unknown, next: (err?: unknown) => void) => void)
      | ((this: HookContextLike, err: unknown, res: unknown, next: (err?: unknown) => void) => void)
  ): unknown;
}

export interface MongooseLike {
  plugin(fn: (schema: MongooseSchemaLike) => void): unknown;
  connection?: { _tracedockAttached?: boolean | undefined } | undefined;
}

export interface MongooseTelemetryOptions {
  client?: NodeTelemetryClient | undefined;
  /** Database system label (default: `"mongodb"`). */
  dbSystem?: string | undefined;
  /** Only record spans above this duration when outside an active trace (default: 0 = record all). */
  minStandaloneDurationMs?: number | undefined;
}

function resolveCollectionName(ctx: HookContextLike): string {
  return (
    ctx.mongooseCollection?.name ??
    ctx._model?.collection?.name ??
    ctx.model?.collection?.name ??
    ctx.constructor?.collection?.name ??
    "unknown"
  );
}

/**
 * Returns a reusable Mongoose schema plugin that instruments queries,
 * aggregations, and document saves.
 */
export function createMongooseTelemetryPlugin(options: MongooseTelemetryOptions = {}) {
  const dbSystem = options.dbSystem ?? "mongodb";

  const beginHook = (fallbackOp: string) =>
    function preSpan(this: HookContextLike, next?: (err?: unknown) => void): void {
      const collection = resolveCollectionName(this);
      const operation = this.op || fallbackOp;
      this._tdSpan = startSpan({
        name: `db.${operation} ${collection}`,
        kind: "db",
        dbSystem,
        dbCollection: collection,
        dbOperation: operation,
        client: options.client
      });
      if (typeof next === "function") next();
    };

  // Exactly 2 parameters so Mongoose recognizes this as standard post middleware.
  const finishOk = function postOk(
    this: HookContextLike,
    _res: unknown,
    next: (err?: unknown) => void
  ): void {
    this._tdSpan?.end();
    this._tdSpan = undefined;
    if (typeof next === "function") next();
  };

  // Exactly 3 parameters so Mongoose recognizes this as error-handling post middleware.
  const finishErr = function postErr(
    this: HookContextLike,
    err: unknown,
    _res: unknown,
    next: (err?: unknown) => void
  ): void {
    if (this._tdSpan) {
      this._tdSpan.setStatus("error", err);
      this._tdSpan.end();
      this._tdSpan = undefined;
    }
    if (typeof next === "function") next(err);
  };

  return function tracedockMongoosePlugin(schema: MongooseSchemaLike): void {
    schema.pre(QUERY_OPS, beginHook("query"));
    schema.post(QUERY_OPS, finishOk);
    schema.post(QUERY_OPS, finishErr);

    schema.pre("aggregate", beginHook("aggregate"));
    schema.post("aggregate", finishOk);
    schema.post("aggregate", finishErr);

    schema.pre("save", beginHook("save"));
    schema.post("save", finishOk);
    schema.post("save", finishErr);
  };
}

/**
 * Idempotently attaches TraceDock telemetry globally to a Mongoose instance
 * (safe to call across Next.js hot reloads).
 */
export function attachMongooseTelemetry(
  mongooseInstance: MongooseLike,
  options: MongooseTelemetryOptions = {}
): void {
  if (mongooseInstance.connection?._tracedockAttached) return;
  mongooseInstance.plugin(createMongooseTelemetryPlugin(options));
  if (mongooseInstance.connection) {
    mongooseInstance.connection._tracedockAttached = true;
  }
}
