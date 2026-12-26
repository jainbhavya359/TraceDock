# TraceDock

A local-first, self-hostable **telemetry SDK, ingestion backend, and project-isolated observability dashboard**. Connect any Next.js, Node/Express, or browser project in **2 lines** to trace API waterfalls, catch database bottlenecks (including N+1 bursts), group errors, track Core Web Vitals, measure user retention, and send webhook alerts.

```text
Your App (Next.js / Node / Browser)
  ──[2-line setup + single project key `td_prj_...`]──►
TraceDock Ingestion API (/api/v1/ingest)
  ├─ Auth + origin check + rate limit + byte cap + schema check + PII redaction
  ├─ Local SQLite store (`node:sqlite`, WAL mode) scoped by `project_id`
  └─ Async webhook alert check (Slack / Discord / HTTPS, 15m cooldown)
        ──► Project-isolated Dashboard UI (Overview · Traces · Errors · Users · Setup)
```

---

## 1. Start TraceDock Locally (2 Minutes)

**Requirement:** Node.js `>= 22.0.0` (uses built-in `node:sqlite` — no Docker or external DB needed locally).

```powershell
# 1. Install dependencies
npm.cmd install

# 2. Build all SDK packages (core, node, nextjs, browser)
npm.cmd run build --workspaces --if-present

# 3. Start the dashboard on http://localhost:3001
npm.cmd run dev --workspace=@tracedock/dashboard
```

*(Optional: you only need `apps/dashboard/.env.local` if you use legacy global keys or daily cron pruning. Copy [`.env.example`](.env.example) to `apps/dashboard/.env.local` whenever you want to customize `TRACEDOCK_DB_PATH`, `TRACEDOCK_RETENTION_DAYS`, or `TRACEDOCK_CRON_SECRET`.)*

### First Sign-In
1. Open **`http://localhost:3001`**.
2. Click **Get started** → create an account (`/signup`).
3. Click **`Try sample project`** to explore a realistic pre-filled project immediately, **or** click **`New project`** to connect your own app.
4. Copy the generated **`td_prj_...`** key shown after creating the project (if you leave the screen, open the project's **Setup** tab and click **`Rotate key`** to get a fresh copyable key).

---

## 2. Connect Your Own Project (Self-Service Guide)

### Step A — Install the local SDK packages in your target project

Until `@tracedock/*` packages are published to npm (see [`docs/PUBLISHING.md`](docs/PUBLISHING.md)), install them directly from this repo using local `file:` paths in your project's `package.json`:

```json
{
  "dependencies": {
    "@tracedock/core": "file:../tracedock/packages/core",
    "@tracedock/node": "file:../tracedock/packages/node",
    "@tracedock/nextjs": "file:../tracedock/packages/nextjs",
    "@tracedock/browser": "file:../tracedock/packages/browser"
  }
}
```

Then run `npm install` inside your target project. *(Adjust `../tracedock` if your project lives in a different directory.)*

> **Tip:** Make sure you ran `npm.cmd run build --workspaces --if-present` inside `tracedock` first so each package's `dist/` folder exists.

### Step B — Add your project key to your app's `.env.local`

Paste the **same** `td_prj_...` key for both server and browser:

```env
TRACEDOCK_KEY=td_prj_your_copied_key
NEXT_PUBLIC_TRACEDOCK_KEY=td_prj_your_copied_key
# Optional locally (defaults to http://localhost:3001/api/v1/ingest).
# Required when TraceDock is hosted at your own HTTPS URL:
TRACEDOCK_ENDPOINT=http://localhost:3001/api/v1/ingest
```

### Step C — Add 2 lines to your app

#### Next.js App Router (Recommended)

1. **`src/instrumentation.ts`** (2 lines — initializes server telemetry and sends an instant `Connected` ping on boot):
   ```ts
   import { connectTraceDock } from "@tracedock/nextjs";
   export const register = connectTraceDock({ key: process.env.TRACEDOCK_KEY! });
   ```
   *(If you use a hosted TraceDock URL, pass `endpoint: process.env.TRACEDOCK_ENDPOINT` too.)*

2. **Optional — Track API routes & Mongoose queries** (gives full request waterfalls and DB bottleneck attribution):
   ```ts
   // src/lib/db.ts — attach once (hot-reload safe)
   import mongoose from "mongoose";
   import { attachMongooseTelemetry } from "@tracedock/nextjs";
   attachMongooseTelemetry(mongoose);

   // src/app/api/orders/route.ts — wrap route handlers
   import { withTelemetry } from "@tracedock/nextjs";
   export const GET = withTelemetry(async () => {
     return Response.json({ ok: true });
   }, { route: "/api/orders" });
   ```

3. **Optional — Browser tracking (Page Views, Core Web Vitals, JS Errors)**:
   ```tsx
   // src/components/TraceDockProvider.tsx
   "use client";
   import { useEffect } from "react";
   import { initTraceDock } from "@tracedock/browser";

   export function TraceDockProvider() {
     useEffect(() => {
       const key = process.env.NEXT_PUBLIC_TRACEDOCK_KEY;
       if (!key) return;
       const td = initTraceDock({ key });
       return () => td.destroy();
     }, []);
     return null;
   }
   ```
   Render `<TraceDockProvider />` inside your root `src/app/layout.tsx`. Initial `TTFB` + `LCP` flush ~3.5s after page load; final `INP` + `CLS` flush on tab hide / page exit.

4. **Optional — `next.config.ts`:** Keep the SDKs external on the server:
   ```ts
   const nextConfig = {
     serverExternalPackages: ["@tracedock/core", "@tracedock/node", "@tracedock/nextjs"]
   };
   ```

#### Node.js / Express

```ts
import express from "express";
import { connectTraceDock, createHttpMiddleware } from "@tracedock/node";

connectTraceDock({ key: process.env.TRACEDOCK_KEY! });

const app = express();
app.use(createHttpMiddleware());
```

#### Plain HTML / Vanilla JS

Serve `packages/browser/dist/index.global.js`:
```html
<script src="/tracedock.global.js"></script>
<script>
  TraceDock.initTraceDock({ key: "td_prj_your_copied_key" });
</script>
```

### Step D — Verify connection live

1. **Restart your target app** (`Ctrl+C`, then `npm run dev`) so `.env.local` and `instrumentation.ts` reload cleanly.
2. Open your project's **Setup** tab in TraceDock (`http://localhost:3001/projects/<id>/setup`).
3. It **auto-checks every 4 seconds** until both turn active:
   - **Server API ✓** — flips green right after your server boots (via the `tracedock.connected` ping) or handles a traced route.
   - **Browser Web ✓** — flips green a few seconds after opening a page in your browser.
4. Click **`Open overview`** (or use the top tabs: **Overview**, **Traces**, **Errors**, **Users**, **Setup**).

---

## 3. What Each Dashboard Tab Shows

| Tab | What You Can Do |
|---|---|
| **Overview** | Health score arc, KPI tiles with period-over-period deltas (`Requests`, `p95 Latency`, `Error Rate`), latency area chart, reliability vs. speed LED comparison, activity heatmap, time-breakdown donut, and top routes/errors for **this project only**. |
| **Traces** | Route latency chart (`p50`/`p95`/`p99` + `200ms` / `1s` target lines), endpoint bottleneck attribution, trace search (`trace_id`, route, method, status code), min-duration chips (`>100ms`, `>500ms`, `>1s`), and clickable parent-child **trace waterfalls** with automatic N+1 detection. |
| **Errors** | Fingerprint-grouped server & browser errors, daily continuous occurrence trend chart, stack trace, redacted JSON payload, and direct link to the failing trace waterfall. |
| **Users** | Day-N retention cohort matrix, latency/error vs. return-rate impact charts, and per-page Core Web Vitals (`LCP`, `INP`, `CLS`). |
| **Setup** | Live **Server API / Browser Web** connection status (auto-polling), last rejected request diagnostic hints, copyable 2-line snippets, **Allowed browser origins**, **Rotate key**, **Webhook Alerts** (Slack / Discord / HTTPS with **Send test**), and **Delete project**. |

---

## 4. Troubleshooting Common Issues

| Symptom | Fix |
|---|---|
| **`Server API` stays waiting** | Restart your target app after editing `.env.local`. Confirm `TRACEDOCK_KEY` starts with `td_prj_` and matches your project in TraceDock. |
| **`Browser Web` stays waiting** | Confirm `NEXT_PUBLIC_TRACEDOCK_KEY` matches `TRACEDOCK_KEY`, delete your app's `.next` folder to clear cached `NEXT_PUBLIC_*` values, restart, and hard-refresh (`Ctrl+Shift+R`). Also check **Allowed browser origins** on the Setup tab includes your exact app URL (e.g., `http://localhost:3000`). |
| **`Last rejected request (HTTP 403)` on Setup** | Add the origin shown in the error banner under **Allowed browser origins** and click **Save origins**. |
| **Web Vitals look empty at first** | Wait ~4 seconds after page load for initial `TTFB`/`LCP`, or switch tabs / close the tab to flush final `INP` and `CLS`. |
| **Charts look stale after pulling/editing** | Restart the TraceDock dev server (`Ctrl+C`, then `npm.cmd run dev --workspace=@tracedock/dashboard`) and hard-refresh your browser (`Ctrl+Shift+R`). |
| **`docker compose` says `dockerDesktopLinuxEngine` not found** | Start **Docker Desktop** from the Start Menu and wait until it shows **Engine running**, then re-run `docker compose up -d --build`. |

---

## 5. Inspect Your Local SQLite Database

Your database lives at:
```text
apps/dashboard/data/tracedock.db
```

- **GUI:** Open it with [DB Browser for SQLite](https://sqlitebrowser.org/) or the **SQLite Viewer** VS Code extension.
- **Quick CLI (Node 22, zero extra installs):**
  ```powershell
  node -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('./apps/dashboard/data/tracedock.db'); console.table(db.prepare('SELECT id, name, key_prefix, last_server_event_at_ms, last_browser_event_at_ms FROM projects').all());"
  ```

Tables: `users`, `auth_sessions`, `projects`, `events`, `spans`, `error_groups`, `error_occurrences`.

---

## 6. Self-Hosting & Production Deployment

To monitor real users from apps deployed on **Vercel, AWS, Render, or Railway**, host `apps/dashboard` at a public HTTPS URL (don't use ephemeral serverless disks with SQLite).

```powershell
# Run with Docker + persistent volume at /data
docker compose up -d --build
```

Then in your deployed app, set `TRACEDOCK_ENDPOINT=https://your-tracedock-domain/api/v1/ingest` and add your deployed app's origin to **Allowed browser origins** in TraceDock's Setup tab.

- Schedule a daily `POST /api/admin/prune` with `Authorization: Bearer $TRACEDOCK_CRON_SECRET` to remove expired telemetry and sessions.
- See [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) for the full production checklist, security breakdown, and [`postgres-schema.sql`](apps/dashboard/src/lib/storage/postgres-schema.sql) for PostgreSQL migration.

---

## 7. Monorepo Structure & Docs

| Path | Purpose |
|---|---|
| `packages/core` | Zero-dep event schema, W3C `traceparent` IDs, PII/secret redaction, fingerprinting, sampling, batcher, safe transport. |
| `packages/node` | `AsyncLocalStorage` context, `connectTraceDock`, `withSpan`, HTTP/Express middleware, graceful shutdown. |
| `packages/nextjs` | `connectTraceDock` (`instrumentation.ts`), `withTelemetry` + `after()` flush, Mongoose plugin, traced `fetch`. |
| `packages/browser` | Lightweight zero-dep browser SDK (page views, SPA routes, early + final Web Vitals, errors, correlated `fetch`). |
| `apps/dashboard` | Next.js 16 observability dashboard, auth, project isolation, `/api/v1/ingest`, webhook alerts, SQLite store. |
| `apps/demo` | Standalone demo server (`npm.cmd run demo`). |
| `scripts/seed.ts` | Optional local sample data generator (`npm.cmd run seed`). |

### Further Reading
- [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) — Docker deployment, cron pruning, auth/security model, Postgres migration.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Correlation protocol, exact percentile/cohort math, storage interface.
- [`docs/INTEGRATION.md`](docs/INTEGRATION.md) — Extended integration examples.
- [`docs/PUBLISHING.md`](docs/PUBLISHING.md) — npm release checklist.

## Verification

```powershell
npm.cmd run typecheck   # TypeScript check across all 6 workspaces
npm.cmd run lint        # ESLint across apps, packages, and scripts
npm.cmd run test        # Vitest suite (17 files, 52 tests)
npm.cmd run build --workspace=@tracedock/dashboard
```
