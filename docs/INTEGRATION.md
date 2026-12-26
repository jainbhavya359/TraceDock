# Integration Guide

Drop TraceDock into any Next.js App Router, Node/Express, or browser application in minutes.

> **Environment tip:** Copy [`.env.example`](../.env.example) to `apps/dashboard/.env.local` and generate strong keys before deploying:
> ```powershell
> node -e "console.log('td_srv_' + require('crypto').randomBytes(24).toString('hex'))"
> ```

---

## 1. Next.js App Router + Mongoose (5-Line Drop-In)

### Step A — Initialize once in `instrumentation.ts`

```ts
// src/instrumentation.ts
import { createInstrumentationRegister } from "@tracedock-dev/nextjs";

export const register = createInstrumentationRegister({
  service: "my-nextjs-app",
  endpoint: process.env.TRACEDOCK_ENDPOINT, // e.g. http://localhost:3001/api/v1/ingest
  apiKey: process.env.TRACEDOCK_SERVER_INGEST_KEY
});
```

### Step B — Attach the Mongoose plugin once in your DB helper

```ts
// src/lib/db.ts
import mongoose from "mongoose";
import { attachMongooseTelemetry } from "@tracedock-dev/nextjs";

attachMongooseTelemetry(mongoose); // hot-reload safe; tracks find/update/save/aggregate + errors
```

### Step C — Wrap any API route handler with `withTelemetry`

```ts
// src/app/api/orders/route.ts
import { withTelemetry } from "@tracedock-dev/nextjs";
import { setTraceUser } from "@tracedock-dev/node";
import Order from "@/models/Order";

export const GET = withTelemetry(
  async () => {
    setTraceUser("user_123"); // optional: links error counts to authenticated user
    const orders = await Order.find({}).limit(25); // auto-linked to trace_id!
    return Response.json({ orders });
  },
  { route: "/api/orders" }
);
```

What happens automatically:
- Extracts incoming W3C `traceparent` / `x-trace-id` / `x-session-id` / `x-visitor-id`.
- Binds `AsyncLocalStorage` so every Mongoose query and `tracedFetch` joins the exact same request waterfall.
- Echoes `x-trace-id` & `traceparent` back on the HTTP response for instant debugging.
- Flushes telemetry inside Next.js **`after()`** so serverless containers do not drop events when the response completes.
- Returns safe generic `500` JSON on unhandled throws (no stack-trace leaks in production).

### Step D — Trace outbound `fetch` calls (optional)

```ts
// src/lib/http.ts
import { createTracedFetch } from "@tracedock-dev/nextjs";

export const apiFetch = createTracedFetch(fetch, {
  // Propagate traceparent + session headers ONLY to services you trust.
  propagateOrigins: ["https://billing.internal"]
});
```

### Step E — Browser tracking (React / Next.js Client Component)

```tsx
// src/components/TraceDockProvider.tsx
"use client";
import { useEffect } from "react";
import { initTraceDock } from "@tracedock-dev/browser";

export function TraceDockProvider() {
  useEffect(() => {
    const td = initTraceDock({
      endpoint: process.env.NEXT_PUBLIC_TRACEDOCK_ENDPOINT!,
      apiKey: process.env.NEXT_PUBLIC_TRACEDOCK_KEY, // write-only public ingest key!
      service: "my-nextjs-web"
    });
    return () => td.destroy();
  }, []);

  return null;
}
```

Use `td.fetch("/api/orders")` for API calls you want correlated end-to-end from browser click → API route → DB spans.

---

## 2. Node.js / Express

```ts
import express from "express";
import {
  initNodeTelemetry,
  installShutdownHooks,
  createHttpMiddleware,
  withSpan
} from "@tracedock-dev/node";

initNodeTelemetry({
  service: "billing-api",
  endpoint: process.env.TRACEDOCK_ENDPOINT,
  apiKey: process.env.TRACEDOCK_SERVER_INGEST_KEY
});
installShutdownHooks();

const app = express();
app.use(createHttpMiddleware());

app.get("/api/invoices", async (_req, res) => {
  const rows = await withSpan({ name: "db.query invoices", kind: "db" }, () => loadInvoices());
  res.json(rows);
});
```

---

## 3. Plain HTML / Vanilla JS (`<script>` tag)

Serve `packages/browser/dist/index.global.js` (`~2.7 KB` gzipped):

```html
<script src="/tracedock.global.js"></script>
<script>
  window.td = TraceDock.initTraceDock({
    endpoint: "https://obs.example.com/api/v1/ingest",
    apiKey: "td_pub_your_write_only_key",
    service: "marketing-site"
  });
</script>
```

---

## 4. Checklist When Replacing Ad-Hoc Logging

1. Replace manual `uuidv4()` route IDs with `withTelemetry` so `AsyncLocalStorage` links every DB call.
2. Drop `> 100ms` production DB log filters inside active traces so N+1 query bursts show up in waterfalls.
3. Add `TRACEDOCK_PUBLIC_INGEST_KEY` + `TRACEDOCK_ALLOWED_ORIGINS` before accepting browser events (never reuse the read key).
4. Keep `TRACEDOCK_READ_KEY` strictly server-side.
5. Pass `route: "/api/orders/[id]"` on dynamic Next.js routes so latency metrics group cleanly instead of creating one row per ID.
