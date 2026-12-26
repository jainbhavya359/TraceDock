# TraceDock

A local-first, self-hostable **telemetry SDK suite, ingestion API, and project-isolated observability dashboard**. Connect any Next.js, Node/Express, or browser app in **minutes**—with **zero-wrapper `/api/*` auto-tracing**—to inspect API waterfalls, catch database bottlenecks (including N+1 bursts), group errors, track Core Web Vitals, measure user retention, and send webhook alerts.

```text
Your App (Next.js / Node / Browser)
  ──[zero-wrapper auto-tracing + single project key `td_prj_...`]──►
TraceDock Ingestion API (/api/v1/ingest)
  ├─ Auth + origin check + rate limit + byte cap + schema check + PII redaction
  ├─ Local SQLite store (`node:sqlite`, WAL mode) scoped by `project_id`
  └─ Async webhook alert check (Slack / Discord / HTTPS, 15m cooldown)
        ──► Project-isolated Dashboard UI (Overview · Traces · Errors · Users · Setup)
```

---

## 1. Published npm Packages

| Package | Purpose | Size / Runtime |
|---|---|---|
| [`@tracedock-dev/core`](packages/core/README.md) | Shared schema, W3C `traceparent` IDs, PII redaction, fingerprinting, sampling, batcher, transport. | Zero deps |
| [`@tracedock-dev/node`](packages/node/README.md) | `AsyncLocalStorage` propagation, zero-wrapper HTTP auto-tracing, Express middleware. | Node `>= 22` (Edge-bundler safe) |
| [`@tracedock-dev/nextjs`](packages/nextjs/README.md) | `connectTraceDock` (`instrumentation.ts`), `onRequestError`, `after()` flush, Mongoose/`fetch` plugins. | Node `>= 22`, optional `next` / `mongoose` |
| [`@tracedock-dev/browser`](packages/browser/README.md) | Page views, SPA routes, Core Web Vitals (`TTFB`, `LCP`, `INP`, `CLS`), JS errors, `sendBeacon`. | Zero deps, `~2.7 KB` gzipped |

---

## 2. Start TraceDock Locally (2 Minutes)

**Requirement:** Node.js `>= 22.0.0` (uses built-in `node:sqlite` — no Docker or external DB needed locally).

```powershell
# 1. Install dependencies
npm.cmd install

# 2. Build all SDK packages (core, node, nextjs, browser)
npm.cmd run build --workspaces --if-present

# 3. Start the dashboard on http://localhost:3001
npm.cmd run dev --workspace=@tracedock-dev/dashboard
```

*(In **Git Bash** / macOS / Linux, use `npm` instead of `npm.cmd`.)*

### First Sign-In
1. Open **`http://localhost:3001`**.
2. Click **Get started** → create an account (`/signup`).
3. Click **`Try sample project`** to explore pre-filled telemetry, **or** click **`New project`** to connect your own app.
4. Copy the generated **`td_prj_...`** key (or open **Setup → Rotate key** later for a fresh copyable key).

---

## 3. Connect Your Own Project (Zero-Wrapper Setup)

### Step A — Install the SDK packages

**Once published to npm:**
```bash
npm install @tracedock-dev/nextjs @tracedock-dev/browser   # Next.js App Router (full-stack)
# or
npm install @tracedock-dev/node @tracedock-dev/browser     # Node.js / Express + browser
```

**Before first npm publish (local workspace or vendored `.tgz`):**
- *Option 1 — Direct local path* (easiest on one machine):
  ```json
  {
    "dependencies": {
      "@tracedock-dev/core": "file:../tracedock/packages/core",
      "@tracedock-dev/node": "file:../tracedock/packages/node",
      "@tracedock-dev/nextjs": "file:../tracedock/packages/nextjs",
      "@tracedock-dev/browser": "file:../tracedock/packages/browser"
    }
  }
  ```
- *Option 2 — Packed `.tgz` tarballs in `vendor/`* (works in CI/deploys without a sibling folder):
  Run from **`tracedock/`** (PowerShell uses `npm.cmd`; Git Bash uses `npm`):
  ```powershell
  npm.cmd run build --workspaces --if-present
  npm.cmd pack --workspace=@tracedock-dev/core --pack-destination "path\to\your-app\vendor"
  npm.cmd pack --workspace=@tracedock-dev/node --pack-destination "path\to\your-app\vendor"
  npm.cmd pack --workspace=@tracedock-dev/nextjs --pack-destination "path\to\your-app\vendor"
  npm.cmd pack --workspace=@tracedock-dev/browser --pack-destination "path\to\your-app\vendor"
  ```
  > **Gotcha when updating existing `0.1.0` tarballs:** `package-lock.json` caches the `sha512` integrity hash of each `.tgz`, so plain `npm install` can keep unpacking stale cached tarballs. Update the lockfile hashes (or bump versions / delete `node_modules/@tracedock-dev` after updating hashes) before restarting your app.

### Step B — Add environment variables to your app

Use `.env` or `.env.local` in your target project (and **restart** your dev server after editing):

```env
TRACEDOCK_KEY=td_prj_your_copied_key
NEXT_PUBLIC_TRACEDOCK_KEY=td_prj_your_copied_key
# Optional locally (defaults to http://localhost:3001/api/v1/ingest).
# Required in production when TraceDock is hosted at your own HTTPS URL:
TRACEDOCK_ENDPOINT=http://localhost:3001/api/v1/ingest
```

*(If your browser talks to a hosted TraceDock URL too, pass `endpoint: process.env.NEXT_PUBLIC_TRACEDOCK_ENDPOINT` into `initTraceDock(...)`.)*

### Step C — Wire up Next.js App Router (Recommended)

1. **`src/instrumentation.ts`** — sends an instant `Connected` ping **and** automatically traces every `/api/*` route with normalized paths (`/api/orders/[id]`):
   ```ts
   import { connectTraceDock } from "@tracedock-dev/nextjs";

   export const register = connectTraceDock({
     key: process.env.TRACEDOCK_KEY!,
     endpoint: process.env.TRACEDOCK_ENDPOINT // optional locally
   });

   // Optional (Next.js 15+): capture unhandled route/render errors automatically
   export { onRequestError } from "@tracedock-dev/nextjs";
   ```
   *(Edge-safe: `@tracedock-dev/node` loads `node:http` via Node 22's `process.getBuiltinModule("node:http")` so Turbopack/Webpack Edge compilation never errors on `instrumentation.ts`. Opt out with `autoTrace: false` or widen with `autoTrace: { pathPrefix: "/" }`.)*

2. **`next.config.ts`** (recommended) — keep server SDKs external so all chunks share one singleton:
   ```ts
   const nextConfig = {
     serverExternalPackages: ["@tracedock-dev/core", "@tracedock-dev/node", "@tracedock-dev/nextjs"]
   };
   export default nextConfig;
   ```

3. **Optional — Mongoose DB query waterfalls** (attach **once** in `src/lib/db.ts`, no need to wrap individual `route.ts` files):
   ```ts
   import mongoose from "mongoose";
   import { attachMongooseTelemetry } from "@tracedock-dev/nextjs";

   attachMongooseTelemetry(mongoose);
   ```
   *(You only need `withTelemetry(...)` on a specific route if you want a custom route label, explicit safe 500 JSON formatting, or Next.js `after()` flushing—it reuses the auto-traced root span without duplicates.)*

4. **Optional — Browser Page Views, Core Web Vitals & JS Errors** (mount **once** in `src/app/layout.tsx`):
   ```tsx
   // src/components/TraceDockProvider.tsx
   "use client";
   import { useEffect } from "react";
   import { initTraceDock } from "@tracedock-dev/browser";

   export function TraceDockProvider() {
     useEffect(() => {
       const key = process.env.NEXT_PUBLIC_TRACEDOCK_KEY;
       if (!key) return;
       const td = initTraceDock({
         key,
         endpoint: process.env.NEXT_PUBLIC_TRACEDOCK_ENDPOINT // optional locally
       });
       return () => td.destroy();
     }, []);
     return null;
   }
   ```
   Initial `TTFB` + `LCP` flush ~3.5s after page load; final `INP` + `CLS` flush on tab hide / page exit.

### Other Runtimes

#### Node.js / Express
```ts
import express from "express";
import { connectTraceDock } from "@tracedock-dev/node";

// Auto-traces all incoming HTTP requests by default (opt out with `autoTrace: false`).
connectTraceDock({ key: process.env.TRACEDOCK_KEY! });

const app = express();
```

#### Plain HTML / Vanilla JS
```html
<script src="https://unpkg.com/@tracedock-dev/browser/dist/index.global.js"></script>
<script>
  TraceDock.initTraceDock({ key: "td_prj_your_copied_key" });
</script>
```

### Step D — Verify connection live
1. Start TraceDock (`http://localhost:3001`), then **restart your target app** (`Ctrl+C`, clear `.next` if upgrading SDKs, then `npm run dev`).
2. Open your project's **Setup** tab (`http://localhost:3001/projects/<id>/setup`). It auto-polls every 4 seconds:
   - **Server API ✓** — flips green right after your server boots (`tracedock.connected` ping).
   - **Browser Web ✓** — flips green a few seconds after loading a page in your browser.
3. Hit any `/api/*` endpoint in your app, wait ~3 seconds, then open **Overview** or **Traces**.

---

## 4. What Each Dashboard Tab Shows

| Tab | What You Can Do |
|---|---|
| **Overview** | Health score arc, KPI tiles with period-over-period deltas (`Requests`, `p95 Latency`, `Error Rate`), latency area chart, reliability vs. speed LED comparison, activity heatmap, time-breakdown donut, and top routes/errors for **this project only**. |
| **Traces** | Route latency chart (`p50`/`p95`/`p99` + `200ms` / `1s` target lines), endpoint bottleneck attribution, trace search (`trace_id`, route, method, status code), min-duration chips (`>100ms`, `>500ms`, `>1s`), and clickable parent-child **trace waterfalls** with automatic N+1 detection. |
| **Errors** | Fingerprint-grouped server & browser errors, continuous daily occurrence trend chart, stack trace, redacted JSON payload, and direct link to the failing trace waterfall. |
| **Users** | Day-N retention cohort matrix, latency/error vs. return-rate impact charts, and per-page Core Web Vitals (`LCP`, `INP`, `CLS`). |
| **Setup** | Live **Server API / Browser Web** connection status (auto-polling), last rejected request diagnostic hints, copyable setup snippets, **Allowed browser origins**, **Rotate key**, **Webhook Alerts** (Slack / Discord / HTTPS with **Send test**), and **Delete project**. |

---

## 5. Deployment Checklist

### A. Publish the SDK packages to npm
All 4 packages include `license`, `repository`, `homepage`, `bugs`, `publishConfig`, `engines`, `files`, `peerDependencies`, and per-package `README.md`.

```powershell
# 1. Run full verification + dry-run pack
npm.cmd run check
npm.cmd run pack:sdks

# 2. Authenticate and publish bottom-up (core -> node -> nextjs -> browser)
npm.cmd login
npm.cmd run publish:sdks
```
Or push a `v*` git tag (or trigger manually) using the included [`.github/workflows/publish-sdks.yml`](.github/workflows/publish-sdks.yml) workflow with an `NPM_TOKEN` secret and SLSA `--provenance`.

### B. Deploy the TraceDock Dashboard & Ingestion API
Do **not** run SQLite on ephemeral serverless disks (Vercel functions). Host `apps/dashboard` on any persistent Docker host (Railway, Render, Fly.io, AWS ECS/EC2, or VPS) with a volume mounted at `/data`:

```powershell
# Start Docker Desktop first on Windows, then:
docker compose up -d --build
```

Then finish production wiring:
1. Put TraceDock behind **HTTPS** (Caddy, Nginx, Cloudflare, or platform TLS). `td_session` automatically sets `Secure` when `x-forwarded-proto: https` is present.
2. In your deployed app's env vars, set `TRACEDOCK_KEY`, `NEXT_PUBLIC_TRACEDOCK_KEY`, `TRACEDOCK_ENDPOINT=https://obs.yourdomain.com/api/v1/ingest`, and `NEXT_PUBLIC_TRACEDOCK_ENDPOINT`.
3. Add your deployed app's exact origin (e.g. `https://your-app.vercel.app`, no trailing slash) under **Allowed browser origins** in the project's **Setup** tab.
4. Schedule a daily cleanup job:
   ```bash
   curl -X POST https://obs.yourdomain.com/api/admin/prune \
     -H "Authorization: Bearer $TRACEDOCK_CRON_SECRET"
   ```
5. Rotate any key that was ever pasted into a chat, screenshot, or commit (**Setup → Rotate key**).

See [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) for the security architecture and [`postgres-schema.sql`](apps/dashboard/src/lib/storage/postgres-schema.sql) for PostgreSQL migration.

---

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| **`Server API` stays waiting (`0 events`)** | Make sure TraceDock is running on `:3001` **before** starting your target app, and restart your target app after editing `.env` / `.env.local`. |
| **`Connected` (pings only), `Traces` shows `0`** | If using vendored `.tgz` tarballs, verify `package-lock.json` integrity hashes match `vendor/*.tgz`, reinstall, delete `.next`, and restart. Trigger any `/api/*` route and wait ~3s. |
| **`Users & Pages` / `Browser Web` stays `0`** | Install `@tracedock-dev/browser`, render `<TraceDockProvider />` once in `src/app/layout.tsx`, confirm `NEXT_PUBLIC_TRACEDOCK_KEY` matches `TRACEDOCK_KEY`, delete `.next`, restart, and hard-refresh (`Ctrl+Shift+R`). |
| **`__import_unsupported` for `http` in Next.js 16** | Upgrade to the latest `@tracedock-dev/node` (uses Node 22's `process.getBuiltinModule("node:http")` instead of a static `import http from "node:http"`). |
| **`npm.cmd` fails in Git Bash / `npm` fails in PowerShell** | In **PowerShell** use `npm.cmd`; in **Git Bash** use `npm`. |
| **`Last rejected request (HTTP 403)` on Setup** | Add the exact origin shown in the banner under **Allowed browser origins** and click **Save origins**. |
| **`docker compose` cannot find `dockerDesktopLinuxEngine`** | Start **Docker Desktop** and wait until it shows **Engine running**, then re-run `docker compose up -d --build`. |

---

## 7. Local SQLite Inspection

Database path: `apps/dashboard/data/tracedock.db` (tables: `users`, `auth_sessions`, `projects`, `events`, `spans`, `error_groups`, `error_occurrences`).

```powershell
node -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('./apps/dashboard/data/tracedock.db'); console.table(db.prepare('SELECT id, name, key_prefix, last_server_event_at_ms, last_browser_event_at_ms FROM projects').all());"
```

---

## 8. Monorepo Structure & Verification

| Path | Purpose |
|---|---|
| `packages/core` | Protocol, IDs, redaction, fingerprinting, sampling, batcher, safe transport. |
| `packages/node` | `AsyncLocalStorage`, `connectTraceDock`, zero-wrapper HTTP auto-tracer, Express middleware. |
| `packages/nextjs` | `connectTraceDock`, `onRequestError`, `withTelemetry`, Mongoose plugin, traced `fetch`. |
| `packages/browser` | Lightweight browser SDK (`~2.7 KB` gzipped). |
| `apps/dashboard` | Next.js 16 dashboard, auth, project isolation, `/api/v1/ingest`, alerts, SQLite store. |
| `apps/demo` | Standalone demo server (`npm.cmd run demo`). |
| `scripts/seed.ts` | Optional sample data generator (`npm.cmd run seed`). |
| `.github/workflows/publish-sdks.yml` | Tag/manual npm release workflow with `--provenance`. |

### Docs
- [`docs/PUBLISHING.md`](docs/PUBLISHING.md) — npm publishing checklist & CI release setup.
- [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) — Docker deployment, cron pruning, security model, Postgres migration.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Correlation protocol, exact percentile/cohort math, storage interface.
- [`docs/INTEGRATION.md`](docs/INTEGRATION.md) — Extended integration examples.

### Checks
```powershell
npm.cmd run typecheck   # All 6 workspaces
npm.cmd run lint        # ESLint across apps, packages, and scripts
npm.cmd run test        # Vitest (17 files, 56 tests)
npm.cmd run pack:sdks   # Build + npm pack --dry-run for all 4 SDK packages
npm.cmd run build --workspace=@tracedock-dev/dashboard
```
