# TraceDock

Zero-wrapper observability SDKs and project-isolated dashboard for **Next.js, Node.js, and Browser apps**. Trace API waterfalls, catch DB bottlenecks (including N+1 bursts), group errors, track Core Web Vitals, measure user retention, and trigger webhook alerts.

**Live Dashboard:** [https://trace-dock.vercel.app/](https://trace-dock.vercel.app/)

```text
Your App (Next.js / Node / Browser)
  ──[zero-wrapper auto-tracing + single project key `td_prj_...`]──►
https://trace-dock.vercel.app/api/v1/ingest
  ├─ Auth + origin check + rate limit + byte cap + schema validation + PII redaction
  ├─ PostgreSQL (Vercel / Neon) or local SQLite (`node:sqlite`, WAL mode) scoped by `project_id`
  └─ Async webhook alert check (Slack / Discord / HTTPS, 15m cooldown)
        ──► Project-isolated Dashboard (Overview · Traces · Errors · Users · Setup)
```

---

## npm Packages (`@tracedock-dev`)

| Package | Purpose | Notes |
|---|---|---|
| [`@tracedock-dev/nextjs`](https://www.npmjs.com/package/@tracedock-dev/nextjs) | Next.js App Router adapter: zero-wrapper `/api/*` auto-tracing, `onRequestError`, `after()` flush, Mongoose & traced `fetch` plugins. | Node `>= 22`, optional `next` / `mongoose` |
| [`@tracedock-dev/browser`](https://www.npmjs.com/package/@tracedock-dev/browser) | Page views, SPA routes, Core Web Vitals (`TTFB`, `LCP`, `INP`, `CLS`), JS errors, `sendBeacon`. | Zero deps, `~2.7 KB` gzipped |
| [`@tracedock-dev/node`](https://www.npmjs.com/package/@tracedock-dev/node) | `AsyncLocalStorage` trace propagation, zero-wrapper HTTP auto-tracing, Express middleware. | Node `>= 22`, Edge-bundler safe |
| [`@tracedock-dev/core`](https://www.npmjs.com/package/@tracedock-dev/core) | Shared schema, W3C `traceparent` IDs, PII redaction, fingerprinting, sampling, batcher, safe transport. | Zero deps |

---

## Quick Start (Connect Any Next.js App in 4 Steps)

### Step 1 — Create a project and copy your key
1. Open [**trace-dock.vercel.app**](https://trace-dock.vercel.app/) and create an account.
2. Click **New project**, enter your app name and allowed browser origin (e.g. `http://localhost:3000` or `https://your-app.vercel.app`).
3. Copy your **`td_prj_...`** key *(you can always generate a fresh copyable key later under **Setup → Rotate key**)*.

### Step 2 — Install the npm packages
```bash
npm install @tracedock-dev/nextjs @tracedock-dev/browser
```

### Step 3 — Add environment variables (`.env.local`)
```env
TRACEDOCK_KEY=td_prj_your_project_key
NEXT_PUBLIC_TRACEDOCK_KEY=td_prj_your_project_key
TRACEDOCK_ENDPOINT=https://trace-dock.vercel.app/api/v1/ingest
NEXT_PUBLIC_TRACEDOCK_ENDPOINT=https://trace-dock.vercel.app/api/v1/ingest
```
*(If self-hosting locally, replace `https://trace-dock.vercel.app` with `http://localhost:3001`.)*

### Step 4 — Wire up your app

#### A. Server telemetry — `src/instrumentation.ts`
Auto-traces every `/api/*` route on Node servers (local `next dev`, `next start`, Docker, Railway, Render, VPS) with normalized paths like `/api/orders/[id]`, and sends an instant `Connected` ping:
```ts
import { connectTraceDock } from "@tracedock-dev/nextjs";

export const register = connectTraceDock({
  key: process.env.TRACEDOCK_KEY!,
  endpoint: process.env.TRACEDOCK_ENDPOINT,
  service: "my-next-app"
});

// Optional (Next.js 15+): capture unhandled server/render errors automatically
export { onRequestError } from "@tracedock-dev/nextjs";
```

> **Deployed on Vercel Serverless?** Vercel's Lambda bridge bypasses Node's `http.Server` and freezes background timers after responses end. Wrap API routes with `withTelemetry(...)` so spans are captured directly inside the route handler and flushed via Next.js `after()` (it safely reuses the auto-traced root span locally with zero duplicates):
> ```ts
> import { withTelemetry } from "@tracedock-dev/nextjs";
>
> export const GET = withTelemetry(async (req) => {
>   return Response.json({ ok: true });
> }, { route: "/api/orders" });
> ```

#### B. Keep server SDKs external — `next.config.ts` *(recommended)*
```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@tracedock-dev/core", "@tracedock-dev/node", "@tracedock-dev/nextjs"]
};

export default nextConfig;
```

#### C. Page views & Core Web Vitals — `src/components/TraceDockProvider.tsx` *(optional)*
```tsx
"use client";
import { useEffect } from "react";
import { initTraceDock } from "@tracedock-dev/browser";

export function TraceDockProvider() {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_TRACEDOCK_KEY;
    if (!key) return;
    const td = initTraceDock({
      key,
      endpoint: process.env.NEXT_PUBLIC_TRACEDOCK_ENDPOINT
    });
    return () => td.destroy();
  }, []);
  return null;
}
```
Render `<TraceDockProvider />` **once** inside your root `src/app/layout.tsx`. Initial `TTFB` + `LCP` flush ~3.5s after page load; final `INP` + `CLS` flush on tab hide / page exit.

#### D. Mongoose DB query waterfalls — `src/lib/db.ts` *(optional)*
Attach **once** (hot-reload safe) so DB spans automatically link under the active API trace:
```ts
import mongoose from "mongoose";
import { attachMongooseTelemetry } from "@tracedock-dev/nextjs";

attachMongooseTelemetry(mongoose);
```

### Verify Connection Live
1. Restart your app's dev server (or redeploy on Vercel after setting env vars).
2. Open your project's **Setup** tab on [trace-dock.vercel.app](https://trace-dock.vercel.app/). It auto-checks every 4 seconds:
   - **Server API ✓** — flips green right after boot (`tracedock.connected` ping).
   - **Browser Web ✓** — flips green a few seconds after loading a page.
3. Hit any `/api/*` endpoint in your app, wait ~3 seconds, and open **Overview** or **Traces**.

---

## Other Runtimes

### Node.js / Express
```bash
npm install @tracedock-dev/node
```
```ts
import express from "express";
import { connectTraceDock } from "@tracedock-dev/node";

// Auto-traces all incoming HTTP requests (opt out with `autoTrace: false`).
connectTraceDock({
  key: process.env.TRACEDOCK_KEY!,
  endpoint: process.env.TRACEDOCK_ENDPOINT
});

const app = express();
```

### Plain HTML / Script Tag
```html
<script src="https://unpkg.com/@tracedock-dev/browser/dist/index.global.js"></script>
<script>
  TraceDock.initTraceDock({
    key: "td_prj_your_project_key",
    endpoint: "https://trace-dock.vercel.app/api/v1/ingest"
  });
</script>
```

---

## Dashboard Overview

| Tab | What You Can Do |
|---|---|
| **Overview** | Health score arc, KPI tiles with period-over-period deltas (`Requests`, `p95 Latency`, `Error Rate`), latency area chart, reliability vs. speed LED comparison, activity heatmap, time-breakdown donut, and top routes/errors. |
| **Traces** | Route latency chart (`p50`/`p95`/`p99` + `200ms` / `1s` target lines), endpoint bottleneck attribution, trace search, min-duration filters, and parent-child **trace waterfalls** with automatic N+1 detection. |
| **Errors** | Fingerprint-grouped server & browser errors, continuous daily trend chart, stack trace, redacted JSON payload, and direct link to the failing trace waterfall. |
| **Users** | Day-N retention cohort matrix, latency/error vs. return-rate impact charts, and per-page Core Web Vitals (`LCP`, `INP`, `CLS`). |
| **Setup** | Live **Server API / Browser Web** status (auto-polling), last rejected request hints, copyable setup snippets, **Allowed browser origins**, **Rotate key**, **Webhook Alerts** (Slack / Discord / HTTPS with **Send test**), and **Delete project**. |

---

## Run or Self-Host TraceDock Yourself

**Requirement:** Node.js `>= 22.0.0`.

### Local Development (Zero-setup SQLite)
When `DATABASE_URL` is **not** set, TraceDock automatically uses built-in `node:sqlite` (`apps/dashboard/data/tracedock.db`).
```powershell
npm.cmd install
npm.cmd run build --workspaces --if-present
npm.cmd run dev --workspace=@tracedock-dev/dashboard
```
Open **`http://localhost:3001`**. *(Use `npm` instead of `npm.cmd` in Git Bash / macOS / Linux.)*

### Deploy Your Own Copy on Vercel + Neon Postgres
When `DATABASE_URL` **is** set, TraceDock automatically switches to `PostgresTelemetryStore` and creates all 7 tables + indexes on first request (`CREATE TABLE IF NOT EXISTS ...`).
1. Import this repo on Vercel with **Root Directory** set to **`apps/dashboard`**.
2. Connect a free **Neon Postgres** database (auto-sets `DATABASE_URL`).
3. Set `TRACEDOCK_RETENTION_DAYS=30` and `TRACEDOCK_CRON_SECRET` (`node -e "console.log('td_cron_' + require('crypto').randomBytes(24).toString('hex'))"`).
4. Deploy and optionally schedule a daily `POST /api/admin/prune` with `Authorization: Bearer $TRACEDOCK_CRON_SECRET`.

### Deploy with Docker (Persistent SQLite)
```bash
docker compose up -d --build
```
See [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) for the security architecture and HTTPS setup.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| **`Server API` stays waiting (`0 events`)** | Restart your app after editing `.env.local`. Confirm `TRACEDOCK_KEY` starts with `td_prj_` and `TRACEDOCK_ENDPOINT` ends with `/api/v1/ingest`. |
| **`Users & Pages` / `Browser Web` stays `0`** | Confirm `@tracedock-dev/browser` is installed, `<TraceDockProvider />` is rendered in `src/app/layout.tsx`, `NEXT_PUBLIC_TRACEDOCK_KEY` matches `TRACEDOCK_KEY`, and your app's exact origin is saved under **Setup → Allowed browser origins**. Delete `.next` and hard-refresh (`Ctrl+Shift+R`) after changing `NEXT_PUBLIC_*` env vars. |
| **`Last rejected request (HTTP 403)` on Setup** | Add the exact origin shown in the banner (no trailing slash) under **Setup → Allowed browser origins**. |
| **`npm.cmd` fails in Git Bash / `npm` fails in PowerShell** | In **PowerShell** use `npm.cmd`; in **Git Bash** use `npm`. |
| **No traces after editing routes** | Hit any `/api/*` endpoint and wait ~3 seconds for the batch flush. |

---

## Monorepo & Verification

| Path | Purpose |
|---|---|
| `packages/core` | Protocol, IDs, redaction, fingerprinting, sampling, batcher, safe transport. |
| `packages/node` | `AsyncLocalStorage`, `connectTraceDock`, zero-wrapper HTTP auto-tracer (`process.getBuiltinModule("node:http")`), Express middleware. |
| `packages/nextjs` | `connectTraceDock`, `onRequestError`, `withTelemetry`, Mongoose plugin, traced `fetch`. |
| `packages/browser` | Lightweight browser SDK (`~2.7 KB` gzipped). |
| `apps/dashboard` | Next.js 16 dashboard, auth, project isolation, `/api/v1/ingest`, alerts, dual SQLite/PostgreSQL store. |
| `apps/demo` | Standalone demo server (`npm.cmd run demo`). |
| `.github/workflows/publish-sdks.yml` | Tag/manual npm release workflow with `--provenance`. |

### Docs
- [`docs/PUBLISHING.md`](docs/PUBLISHING.md) — Publishing `@tracedock-dev/*` updates to npm.
- [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) — Docker deployment, cron pruning, security model.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Correlation protocol, percentile/cohort math, storage contract.
- [`docs/INTEGRATION.md`](docs/INTEGRATION.md) — Extended integration examples.

### Verification
```powershell
npm.cmd run typecheck   # All 6 workspaces
npm.cmd run lint        # ESLint across apps, packages, and scripts
npm.cmd run test        # Vitest (17 files, 56 tests)
npm.cmd run pack:sdks   # Build + npm pack --dry-run for all 4 SDK packages
npm.cmd run build --workspace=@tracedock-dev/dashboard
```
