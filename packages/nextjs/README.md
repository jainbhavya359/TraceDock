# @tracedock-dev/nextjs

Next.js App Router telemetry adapter for [TraceDock](https://github.com/jainbhavya359/TraceDock). Connect once in `src/instrumentation.ts` for **zero-wrapper `/api/*` auto-tracing**, normalized route paths (`/api/orders/[id]`), Next.js 15+ `onRequestError` capture, serverless-safe `after()` flushing, and optional Mongoose/`fetch` waterfall plugins.

**Requires:** Node.js `>= 22.0.0`. Optional peer dependencies: `next >= 14.0.0`, `mongoose >= 7.0.0`.

## Install

```bash
npm install @tracedock-dev/nextjs
```

## Quick Start

### 1. `src/instrumentation.ts`
```ts
import { connectTraceDock } from "@tracedock-dev/nextjs";

export const register = connectTraceDock({
  key: process.env.TRACEDOCK_KEY!,
  endpoint: process.env.TRACEDOCK_ENDPOINT // optional locally
});

// Optional (Next.js 15+): capture unhandled server/render errors automatically
export { onRequestError } from "@tracedock-dev/nextjs";
```

### 2. Optional — `next.config.ts`
Keep the SDKs external on the server so chunks share one global singleton:
```ts
const nextConfig = {
  serverExternalPackages: ["@tracedock-dev/core", "@tracedock-dev/node", "@tracedock-dev/nextjs"]
};
export default nextConfig;
```

### 3. Optional — Mongoose DB query waterfalls (attach once in `src/lib/db.ts`)
```ts
import mongoose from "mongoose";
import { attachMongooseTelemetry } from "@tracedock-dev/nextjs";

attachMongooseTelemetry(mongoose);
```

No need to wrap every `route.ts` file with `withTelemetry(...)`. If you do wrap a specific route for a custom label or safe 500 JSON formatting, it automatically reuses the auto-traced root span and never emits duplicates.

## License

MIT
